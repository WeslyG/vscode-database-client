// What the delete button sends to the server.
//
// The statement was built inside the confirm dialog, so a wrong WHERE clause could only be found by
// reading the file. These cases are the ones the comments in that code claim it handles: a single
// key, a composite key, an Elasticsearch document id, a Mongo document, and a selected row that has
// no key value at all.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root, requireTs } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const loadDeleteSql = () => {
    const source = read(path.join("src", "vue", "result", "util", "deleteSql.js"))
        .replace(/^export default \{[\s\S]*?\};$/m, "")
        .replace(/^export /gm, "");
    return new Function(`${source}; return { deleteStatementOf, DELETE_ERROR };`)();
};
const { deleteStatementOf, DELETE_ERROR } = loadDeleteSql();
const { wrapByDb } = requireTs("src/common/wrapper.js");
const { quoteLiteral } = requireTs("src/common/sqlValue.js");

const build = (extra) => deleteStatementOf({
    dbType: "MySQL",
    table: "orders",
    primaryKey: "id",
    primaryKeyList: [{ name: "id", type: "int" }],
    rows: [],
    wrap: (name) => wrapByDb(name, extra && extra.dbType ? extra.dbType : "MySQL"),
    quote: (type, value) => quoteLiteral(type, value, extra && extra.dbType ? extra.dbType : "MySQL"),
    typeOf: () => "int",
    ...extra,
});

// --- nothing selected
{
    assert.deepStrictEqual(build({}), { error: DELETE_ERROR.NO_ROWS });
}

// --- a single key
{
    const one = build({ rows: [{ id: 7 }] });
    assert.strictEqual(one.sql, "DELETE FROM orders WHERE id=7", "an ordinary name needs no quotes");
    const two = build({ rows: [{ id: 7 }, { id: 8 }] });
    assert.strictEqual(two.sql, "DELETE FROM orders WHERE id in (7,8)", "several rows go in one IN");
}

// --- a text key is quoted as a literal, an identifier is quoted for the dialect
{
    const text = build({ rows: [{ id: "A-1" }], typeOf: () => "varchar" });
    assert.strictEqual(text.sql, "DELETE FROM orders WHERE id='A-1'");
    const reserved = build({ table: "order", rows: [{ id: 1 }] });
    assert.strictEqual(reserved.sql, "DELETE FROM `order` WHERE id=1", "a reserved word is quoted");
    const pg = build({ dbType: "PostgreSQL", table: "order", rows: [{ id: 1 }] });
    // PostgreSQL quotes every identifier, MySQL only the ones that need it
    assert.strictEqual(pg.sql, 'DELETE FROM "order" WHERE "id"=1', "each dialect quotes its own way");
}

// --- a row without a key value cannot be named, and used to produce `=undefined`
{
    assert.deepStrictEqual(build({ rows: [{ id: null }] }), { error: DELETE_ERROR.UNADDRESSABLE });
    assert.deepStrictEqual(build({ rows: [{ id: undefined }] }), { error: DELETE_ERROR.UNADDRESSABLE });
    // the addressed rows are still deleted, the others are skipped
    const mixed = build({ rows: [{ id: null }, { id: 3 }] });
    assert.strictEqual(mixed.sql, "DELETE FROM orders WHERE id=3");
}

// --- a composite key puts every column in the WHERE clause
{
    const composite = build({
        primaryKey: "product_id",
        primaryKeyList: [{ name: "order_id", type: "int" }, { name: "product_id", type: "int" }],
        rows: [{ order_id: 1, product_id: 5 }],
    });
    assert.strictEqual(composite.sql, "DELETE FROM orders WHERE (order_id=1 AND product_id=5)");
    const two = build({
        primaryKey: "product_id",
        primaryKeyList: [{ name: "order_id", type: "int" }, { name: "product_id", type: "int" }],
        rows: [{ order_id: 1, product_id: 5 }, { order_id: 2, product_id: 5 }],
    });
    assert.strictEqual(
        two.sql,
        "DELETE FROM orders WHERE (order_id=1 AND product_id=5) OR (order_id=2 AND product_id=5)",
        "each row gets its own clause"
    );
    // a row missing one of the keys would have produced `product_id=null` and matched nothing
    const partial = build({
        primaryKey: "product_id",
        primaryKeyList: [{ name: "order_id", type: "int" }, { name: "product_id", type: "int" }],
        rows: [{ order_id: 1, product_id: null }],
    });
    assert.deepStrictEqual(partial, { error: DELETE_ERROR.UNADDRESSABLE });
}

// --- Elasticsearch: the id is a path segment or a raw bulk field, never a SQL literal
{
    const one = build({ dbType: "ElasticSearch", table: "orders", primaryKey: "_id", rows: [{ _id: "A-1001" }] });
    assert.strictEqual(one.sql, "DELETE /orders/_doc/A-1001");
    const encoded = build({ dbType: "ElasticSearch", table: "orders", primaryKey: "_id", rows: [{ _id: "a/b c" }] });
    assert.strictEqual(encoded.sql, "DELETE /orders/_doc/a%2Fb%20c", "a slash or a space is escaped, not quoted");
    const many = build({
        dbType: "ElasticSearch",
        table: "orders",
        primaryKey: "_id",
        rows: [{ _id: "A-1001" }, { _id: 7 }],
    });
    assert.strictEqual(
        many.sql,
        'POST /_bulk\n{ "delete" : { "_index" : "orders", "_id" : "A-1001" } }\n{ "delete" : { "_index" : "orders", "_id" : "7" } }\n',
        "a bulk body ends with a newline and carries the ids raw"
    );
    // a document with no id used to be sent as DELETE /orders/_doc/undefined
    const missing = build({ dbType: "ElasticSearch", table: "orders", primaryKey: "_id", rows: [{ _id: null }] });
    assert.deepStrictEqual(missing, { error: DELETE_ERROR.UNADDRESSABLE });
}

// --- Mongo: deleteMany over the selected _id values
{
    const mongo = build({
        dbType: "MongoDB",
        database: "shop",
        table: "orders",
        primaryKey: "_id",
        rows: [{ _id: "A-1001" }, { _id: "A-1002" }],
        typeOf: () => "string",
    });
    assert.match(mongo.sql, /^db\('shop'\)\.collection\("orders"\)/);
    assert.match(mongo.sql, /deleteMany\(\{_id:\{\$in:\['A-1001','A-1002'\]\}\}\)$/);
    const none = build({ dbType: "MongoDB", database: "shop", table: "orders", primaryKey: "_id", rows: [{ _id: null }] });
    assert.deepStrictEqual(none, { error: DELETE_ERROR.UNADDRESSABLE }, "an empty $in is not a delete");
}

// --- the page keeps no statement building of its own
{
    const app = read(path.join("src", "vue", "result", "App.vue"));
    assert.ok(!/DELETE FROM \$\{table\}/.test(app), "App.vue does not build DELETE text itself");
    assert.ok(!/_bulk\\n/.test(app), "App.vue does not build the bulk body itself");
    assert.match(app, /deleteStatementOf/, "the page calls the module");
    assert.match(app, /statement\.error/, "and reports the reason the module returns");
}

console.log("resultDeleteSql: single and composite keys, ES ids, Mongo documents, unaddressable rows");
