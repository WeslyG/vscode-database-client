// The SQL a schema comparison produces. This is the most dangerous text the extension writes: it
// runs on a real database, and a wrong statement drops a column or a table. The comparison used to
// live inside the webview service with no test at all.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const { diffTables, diffColumns } = requireTs("src/service/diff/schemaDiff.ts");
const { DatabaseType } = requireTs("src/common/constants.ts");
const { wrapByDb } = requireTs("src/common/wrapper.js");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// the wrapper of the test: an identifier is quoted, and a plain one is visibly quoted, so a
// missing wrap shows up as a bare name in the statement
const wrap = (identifier) => `"${identifier}"`;
const options = (dbType) => ({ dbType, wrap });

// --- nothing changed, nothing to run
assert.deepStrictEqual(diffTables([], [], options(DatabaseType.MYSQL)), []);
assert.deepStrictEqual(
    diffTables(
        [{ label: "users", columns: [{ label: "id", type: "int" }] }],
        [{ label: "users", columns: [{ label: "id", type: "int" }] }],
        options(DatabaseType.MYSQL),
    ),
    [],
    "identical tables produce no statements",
);

// --- a table only on the source side is dropped
assert.deepStrictEqual(
    diffTables([{ label: "old_table", columns: [] }], [], options(DatabaseType.MYSQL)),
    [{ type: "remove", sql: 'DROP TABLE "old_table";' }],
    "the drop names the table, quoted",
);

// --- a table only on the target side is added from its CREATE statement
assert.deepStrictEqual(
    diffTables([], [{ label: "new_table", columns: [], source: "CREATE TABLE new_table (id int);" }], options(DatabaseType.MYSQL)),
    [{ type: "add", sql: "CREATE TABLE new_table (id int);" }],
    "the create statement is used as it came from the server",
);
assert.deepStrictEqual(
    diffTables([], [{ label: "no_source", columns: [] }], options(DatabaseType.MYSQL)),
    [{ type: "add", sql: "" }],
    "a table whose create statement could not be read still appears, with empty sql",
);

// --- a column only on the source side is dropped, quoted
assert.deepStrictEqual(
    diffColumns(
        { label: "users", columns: [{ label: "legacy", type: "int", table: "users" }] },
        { label: "users", columns: [] },
        options(DatabaseType.MYSQL),
    ),
    [{ type: "remove", sql: 'ALTER TABLE "users" DROP COLUMN "legacy";' }],
    "a removed column is dropped by name",
);

// --- a column only on the target side is added, and SQL Server has no COLUMN keyword
assert.deepStrictEqual(
    diffColumns(
        { label: "users", columns: [] },
        { label: "users", columns: [{ label: "mail", type: "varchar(120)", table: "users" }] },
        options(DatabaseType.MYSQL),
    ),
    [{ type: "add", sql: 'ALTER TABLE "users" ADD COLUMN "mail" varchar(120);' }],
    "MySQL adds a column with COLUMN",
);
assert.deepStrictEqual(
    diffColumns(
        { label: "users", columns: [] },
        { label: "users", columns: [{ label: "mail", type: "varchar(120)", table: "users" }] },
        options(DatabaseType.MSSQL),
    ),
    [{ type: "add", sql: 'ALTER TABLE "users" ADD "mail" varchar(120);' }],
    "SQL Server adds a column without COLUMN",
);

// --- a changed type takes the target's type, in the dialect's own form
assert.deepStrictEqual(
    diffColumns(
        { label: "users", columns: [{ label: "age", type: "int", table: "users" }] },
        { label: "users", columns: [{ label: "age", type: "bigint", table: "users" }] },
        options(DatabaseType.MYSQL),
    ),
    [{ type: "change", sql: 'ALTER TABLE "users" CHANGE "age" "age" bigint ;' }],
    "MySQL changes a column by naming it twice",
);
// SQL Server alters in place without a keyword, PostgreSQL and DuckDB require TYPE: the old code
// wrote "ALTER COLUMN age bigint" for all three, which PostgreSQL rejects
for (const [dbType, expected] of [
    [DatabaseType.MSSQL, 'ALTER TABLE "users" ALTER COLUMN "age" bigint'],
    [DatabaseType.PG, 'ALTER TABLE "users" ALTER COLUMN "age" TYPE bigint'],
    [DatabaseType.DUCKDB, 'ALTER TABLE "users" ALTER COLUMN "age" TYPE bigint'],
]) {
    assert.deepStrictEqual(
        diffColumns(
            { label: "users", columns: [{ label: "age", type: "int", table: "users" }] },
            { label: "users", columns: [{ label: "age", type: "bigint", table: "users" }] },
            options(dbType),
        ),
        [{ type: "change", sql: expected }],
        `${dbType} alters the column in place`,
    );
}

// --- the other engines spell it their own way; the MySQL form is wrong for all of these
{
    const change = (dbType) => diffColumns(
        { label: "users", columns: [{ label: "age", type: "int", table: "users" }] },
        { label: "users", columns: [{ label: "age", type: "bigint", table: "users" }] },
        options(dbType),
    )[0].sql;
    assert.strictEqual(change(DatabaseType.ORACLE), 'ALTER TABLE "users" MODIFY ("age" bigint)', "Oracle modifies in parentheses");
    assert.strictEqual(change(DatabaseType.CASSANDRA), 'ALTER TABLE "users" ALTER "age" TYPE bigint', "CQL alters the type");
    assert.strictEqual(change(DatabaseType.CLICKHOUSE), 'ALTER TABLE "users" MODIFY COLUMN "age" bigint', "ClickHouse modifies the column");
    assert.strictEqual(change(DatabaseType.SQLITE), 'ALTER TABLE "users" CHANGE "age" "age" bigint ;', "SQLite has no way to change a type: it gets the MySQL form and the server refuses it");

    const add = (dbType) => diffColumns(
        { label: "users", columns: [] },
        { label: "users", columns: [{ label: "mail", type: "text", table: "users" }] },
        options(dbType),
    )[0].sql;
    assert.strictEqual(add(DatabaseType.ORACLE), 'ALTER TABLE "users" ADD ("mail" text);', "Oracle adds in parentheses");
    assert.strictEqual(add(DatabaseType.CASSANDRA), 'ALTER TABLE "users" ADD "mail" text;', "CQL adds without COLUMN");
    assert.strictEqual(add(DatabaseType.CLICKHOUSE), 'ALTER TABLE "users" ADD COLUMN "mail" text;', "ClickHouse adds with COLUMN");
    assert.strictEqual(add(DatabaseType.PG), 'ALTER TABLE "users" ADD COLUMN "mail" text;', "PostgreSQL adds with COLUMN");
}

// --- identifiers that need quoting are quoted everywhere, not only in the drop
{
    const items = diffTables(
        [
            {
                label: "order",
                columns: [
                    { label: "old column", type: "int", table: "order" },
                    { label: "sum", type: "int", table: "order" },
                ],
            },
        ],
        [
            {
                label: "order",
                columns: [
                    { label: "sum", type: "bigint", table: "order" },
                    { label: "new column", type: "text", table: "order" },
                ],
            },
        ],
        options(DatabaseType.MYSQL),
    );
    assert.deepStrictEqual(items, [
        { type: "remove", sql: 'ALTER TABLE "order" DROP COLUMN "old column";' },
        { type: "change", sql: 'ALTER TABLE "order" CHANGE "sum" "sum" bigint ;' },
        { type: "add", sql: 'ALTER TABLE "order" ADD COLUMN "new column" text;' },
    ], "a reserved table name and a column with a space are quoted in every statement");
    for (const item of items) {
        assert.ok(!/\border\b(?!")/.test(item.sql.replace(/"order"/g, "")), `nothing is left unquoted: ${item.sql}`);
    }
}

// --- the column knows its table; a table label is the fallback
assert.deepStrictEqual(
    diffColumns({ label: "users", columns: [] }, { label: "users", columns: [{ label: "mail", type: "text" }] }, options(DatabaseType.MYSQL)),
    [{ type: "add", sql: 'ALTER TABLE "users" ADD COLUMN "mail" text;' }],
    "the table label is used when the column does not carry one",
);

// --- several tables at once keep their own order of statements
{
    const items = diffTables(
        [
            { label: "b", columns: [{ label: "x", type: "int", table: "b" }] },
            { label: "a", columns: [] },
        ],
        [
            { label: "a", columns: [{ label: "y", type: "int", table: "a" }] },
            { label: "c", columns: [], source: "CREATE TABLE c (id int);" },
        ],
        options(DatabaseType.MYSQL),
    );
    assert.deepStrictEqual(items, [
        { type: "remove", sql: 'DROP TABLE "b";' },
        { type: "add", sql: 'ALTER TABLE "a" ADD COLUMN "y" int;' },
        { type: "add", sql: "CREATE TABLE c (id int);" },
    ], "removals first, then additions, each in its own table");
}

// --- with the real wrapper: a plain name is left alone, an unusual one is quoted
{
    const plain = diffTables([{ label: "users", columns: [] }], [], { dbType: DatabaseType.MYSQL, wrap: (id) => wrapByDb(id, DatabaseType.MYSQL) });
    assert.deepStrictEqual(plain, [{ type: "remove", sql: "DROP TABLE users;" }], "a plain name stays unquoted");
    const unusual = diffTables([{ label: "my table", columns: [] }], [], { dbType: DatabaseType.PG, wrap: (id) => wrapByDb(id, DatabaseType.PG) });
    assert.deepStrictEqual(unusual, [{ type: "remove", sql: 'DROP TABLE "my table";' }], "a name with a space is quoted");
    const reserved = diffColumns(
        { label: "order", columns: [{ label: "group", type: "int", table: "order" }] },
        { label: "order", columns: [{ label: "group", type: "bigint", table: "order" }] },
        { dbType: DatabaseType.MYSQL, wrap: (id) => wrapByDb(id, DatabaseType.MYSQL) },
    );
    assert.deepStrictEqual(reserved, [{ type: "change", sql: "ALTER TABLE `order` CHANGE `group` `group` bigint ;" }], "a reserved word is quoted with the dialect's own quotes");
}

// --- the service walks the tree and the module makes the decisions
{
    const service = read(path.join("src", "service", "diff", "diffService.ts"));
    assert.match(service, /import \{ DiffColumn, DiffTable, SqlDiffItem, diffTables \} from "\.\/schemaDiff"/, "the service uses the module");
    assert.ok(!/comapreChilds/.test(service), "the misspelled copy is gone");
    assert.ok(!/Drop table/.test(service), "the service writes no SQL of its own");
    assert.match(service, /only a table the source side does not have[\s\S]{0,200}showSource\(false\)/, "the create statement is read only for a new table");
    assert.match(service, /child instanceof ColumnNode/, "only columns are compared");
}

console.log("schemaDiff: drops, adds and type changes per dialect, with every identifier quoted");
