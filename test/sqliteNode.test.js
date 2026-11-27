// SQLite runs in-process through node:sqlite, the module Node ships. Nothing is
// installed on any platform: the file is the database and the engine is the runtime.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const setup = require("./testSetup.js");

const root = path.resolve(__dirname, "..");

// --- the runtime really has the module, otherwise everything below is a lie
let DatabaseSync;
try {
    ({ DatabaseSync } = require("node:sqlite"));
} catch (error) {
    throw new Error(`node:sqlite is missing from this runtime (${process.version}): ${error.message}`);
}
assert.strictEqual(typeof DatabaseSync, "function");

const { SQLite } = setup.requireTs("src/service/connect/sqlite/index.ts");
const { splitStatements } = require("../src/common/sqlStatements.js");

// --- statement splitting: prepare() takes one statement, so the split has to be exact
assert.deepStrictEqual(splitStatements("select 1"), ["select 1"]);
assert.deepStrictEqual(splitStatements("select 1; select 2"), ["select 1", "select 2"]);
assert.deepStrictEqual(splitStatements("select 1;;  ;select 2;"), ["select 1", "select 2"]);
// semicolons inside literals and identifiers are not separators
assert.deepStrictEqual(splitStatements("select 'a;b'"), ["select 'a;b'"]);
assert.deepStrictEqual(splitStatements("select 'it''s; fine'"), ["select 'it''s; fine'"]);
assert.deepStrictEqual(splitStatements('select "a;b" from t'), ['select "a;b" from t']);
assert.deepStrictEqual(splitStatements("select [a;b] from t"), ["select [a;b] from t"]);
assert.deepStrictEqual(splitStatements("select `a;b` from t"), ["select `a;b` from t"]);
// comments are not statements, and a semicolon inside one is not a separator
assert.deepStrictEqual(splitStatements("-- hi; there\nselect 1"), ["-- hi; there\nselect 1"]);
assert.deepStrictEqual(splitStatements("/* a;b */ select 1"), ["/* a;b */ select 1"]);
assert.deepStrictEqual(splitStatements("-- only a comment\n"), []);
assert.deepStrictEqual(splitStatements("   \n\t "), []);
// triggers keep their body: BEGIN ... END is not split on the inner semicolons
const trigger = "create trigger t after insert on a begin update b set x = 1; update c set y = 2; end";
assert.deepStrictEqual(splitStatements(trigger).length, 1);

// --- a real database round trip
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "airdb-sqlite-"));
const file = path.join(dir, "test.db");
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "airdb-sqlite-dialect-"));
const file2 = path.join(dir2, "dialect.db");
const db = new SQLite(file);

(async () => {
    let res = await db.query("create table t (id integer primary key, name text, ratio real, payload blob)");
    assert.strictEqual(res.fields.length, 0, "create returns no columns");
    assert.strictEqual(res.affectedRows, 0);

    res = await db.query("insert into t (name, ratio, payload) values ('alpha', 1.5, x'00ff'), ('beta', 2, null)");
    assert.strictEqual(res.affectedRows, 2, "the insert reports two changed rows");
    assert.strictEqual(res.lastInsertRowid, 2);

    res = await db.query("select id, name, ratio, payload from t order by id");
    assert.deepStrictEqual(res.fields.map((f) => f.name), ["id", "name", "ratio", "payload"]);
    assert.strictEqual(res.rows.length, 2);
    // values keep their type: no more parsing text out of a CLI
    assert.strictEqual(res.rows[0].id, 1);
    assert.strictEqual(res.rows[0].name, "alpha");
    assert.strictEqual(res.rows[0].ratio, 1.5);
    assert.ok(Buffer.isBuffer(res.rows[0].payload), "blobs become buffers");
    assert.deepStrictEqual([...res.rows[0].payload], [0x00, 0xff]);
    assert.strictEqual(res.rows[1].payload, null);

    // an empty result still knows its columns, which the old CLI path could not say
    res = await db.query("select id, name from t where id < 0");
    assert.strictEqual(res.rows.length, 0);
    assert.deepStrictEqual(res.fields.map((f) => f.name), ["id", "name"]);

    // several statements come back as several results
    res = await db.query("select count(*) as n from t; select name from t order by name");
    assert.ok(Array.isArray(res), "two statements give two results");
    assert.strictEqual(res.length, 2);
    assert.strictEqual(res[0].rows[0].n, 2);
    assert.deepStrictEqual(res[1].rows.map((r) => r.name), ["alpha", "beta"]);

    // bind parameters reach the driver instead of being pasted into the SQL text
    res = await db.query("insert into t (name, ratio) values (?, ?)", ["gamma", 3.25]);
    assert.strictEqual(res.affectedRows, 1);
    res = await db.query("select name, ratio from t where name = ?", ["gamma"]);
    assert.deepStrictEqual(res.rows, [{ name: "gamma", ratio: 3.25 }]);
    // a value that would be a syntax error if inlined is just a string now
    res = await db.query("select ? as quoted", ["it's; not a statement"]);
    assert.strictEqual(res.rows[0].quoted, "it's; not a statement");

    // errors surface as rejections with SQLite's own message
    await assert.rejects(db.query("select * from missing_table"), /no such table/);

    // foreign keys are on, so a broken reference is refused
    await db.query("create table parent (id integer primary key)");
    await db.query("create table child (id integer primary key, parent_id integer references parent(id))");
    await assert.rejects(db.query("insert into child (parent_id) values (99)"), /FOREIGN KEY/i);

    // transactions are real now
    db.begin();
    await db.query("insert into parent (id) values (1)");
    db.rollback();
    res = await db.query("select count(*) as n from parent");
    assert.strictEqual(res.rows[0].n, 0, "rollback discards the insert");

    db.begin();
    await db.query("insert into parent (id) values (2)");
    db.commit();
    res = await db.query("select count(*) as n from parent");
    assert.strictEqual(res.rows[0].n, 1, "commit keeps it");

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });

    // --- the dialect SQL has to survive node:sqlite, which does not accept "string"
    // literals the way the old CLI did
    const { SqliTeDialect } = setup.requireTs("src/service/dialect/sqliteDialect.ts");
    const dialect = new SqliTeDialect();
    const listing = new SQLite(file2);
    await listing.query("create table t (id integer primary key, name text)");
    await listing.query("create view v as select id from t");
    let out = await listing.query(dialect.showTables(""));
    assert.deepStrictEqual(out.rows.map((row) => row.name), ["t"], "tables are listed");
    out = await listing.query(dialect.showViews(""));
    assert.deepStrictEqual(out.rows.map((row) => row.name), ["v"], "views are listed");
    out = await listing.query(dialect.showColumns("", "t"));
    assert.deepStrictEqual(out.rows.map((row) => row.name), ["id", "name"], "columns come from pragma");
    out = await listing.query(dialect.showTableSource("", "t"));
    assert.match(out.rows[0]["Create Table"], /create table t/i, "the ddl comes back");
    out = await listing.query(dialect.showIndex("", "t"));
    assert.deepStrictEqual(out.rows, [], "no index is an empty list, not an error");
    listing.close();
    fs.rmSync(dir2, { recursive: true, force: true });

    // --- the extension must not mention a CLI anywhere
    const source = fs.readFileSync(path.join(root, "src/service/connect/sqlite/index.ts"), "utf8");
    assert.ok(source.includes("node:sqlite"), "the connector uses the built-in module");
    assert.ok(!/spawn|child_process/.test(source), "no subprocess and no text parsing");
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    assert.ok(!JSON.stringify(pkg).includes("sqlite3Path"), "the CLI path setting is gone");
    assert.ok(!fs.existsSync(path.join(root, "sqlite")), "the vendored binary folder is gone");
    assert.ok(!fs.existsSync(path.join(root, "src/service/connect/sqlite/streamParser.ts")));
    assert.ok(!fs.existsSync(path.join(root, "src/service/connect/sqlite/resultSetParser.ts")));

    console.log("sqliteNode: in-process SQLite, no install, no CLI parsing");
})();
