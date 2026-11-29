// The statement splitter and the per-database decisions around it. Every case here is a
// statement that a real server accepts; a splitter that does not know the syntax cuts it in
// half and the server answers with a syntax error the user cannot explain.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const { splitStatements, dialectOf, isOnlyComments } = require("../src/common/sqlStatements.js");

const one = (sql, dbType) => {
    const statements = splitStatements(sql, dbType);
    assert.strictEqual(statements.length, 1, `${dbType}: ${sql} stays one statement, got ${JSON.stringify(statements)}`);
    return statements[0];
};

// --- the syntax that differs between databases
// MySQL ends a line with '#'
one("select 1 # a;b\nfrom t", "MySQL");
assert.deepStrictEqual(splitStatements("select 1 # a;b\nfrom t; select 2", "MySQL"), ["select 1 # a;b\nfrom t", "select 2"]);
// ...and a backslash escapes the next character inside a literal
one("select 'a\\';b' as x", "MySQL");
one("select 'a\\';b' as x", "ClickHouse");
// PostgreSQL: a backslash is literal unless the string is E'...'
one("select 'a\\' as x", "PostgreSQL");
one("select E'a\\';b' as x", "PostgreSQL");
// PostgreSQL bodies can carry any tag, not just $$
one("do $body$ begin perform 1; end $body$", "PostgreSQL");
assert.deepStrictEqual(splitStatements("do $$ begin perform 1; end $$; select 1", "PostgreSQL").length, 2);
// Oracle's alternative quoting keeps the quote inside the text
one("select q'[it's; fine]' from dual", "Oracle");
one("select Q'{a;b}' from dual", "Oracle");
// CQL wraps a function body in $$
one("create function f() returns int language java as $$ return 1; $$", "Cassandra");
// CQL: a batch is one statement, its inner semicolons belong to it
const batch = "BEGIN BATCH\ninsert into k.t (id) values (1);\ninsert into k.t (id) values (2);\nAPPLY BATCH;";
assert.strictEqual(splitStatements(batch, "Cassandra").length, 1, "a batch must stay whole");
assert.ok(splitStatements(batch, "Cassandra")[0].endsWith("APPLY BATCH"), "the batch keeps its APPLY");
assert.strictEqual(splitStatements(batch, "MySQL").length, 3, "only CQL knows a batch");
assert.strictEqual(splitStatements("BEGIN UNLOGGED BATCH\ninsert into k.t (id) values (1);\nAPPLY BATCH", "Cassandra").length, 1);
assert.strictEqual(splitStatements("select 1; select 2;", "Cassandra").length, 2, "a plain script still splits");
// SQL Server: N'...' and [bracketed; identifiers]
one("select N'a;b'", "SqlServer");
one("select [a;b] from t", "SqlServer");

// --- the cases that already worked and must keep working
assert.deepStrictEqual(splitStatements("select 1; select 2"), ["select 1", "select 2"]);
assert.deepStrictEqual(splitStatements("select 1;;  ;select 2;"), ["select 1", "select 2"]);
assert.deepStrictEqual(splitStatements("select 'it''s; fine'"), ["select 'it''s; fine'"]);
assert.deepStrictEqual(splitStatements('select "a;b" from t'), ['select "a;b" from t']);
assert.deepStrictEqual(splitStatements("select `a;b` from t"), ["select `a;b` from t"]);
assert.deepStrictEqual(splitStatements("-- hi; there\nselect 1"), ["-- hi; there\nselect 1"]);
assert.deepStrictEqual(splitStatements("/* a;b */ select 1"), ["/* a;b */ select 1"]);
assert.deepStrictEqual(splitStatements("-- only a comment\n"), []);
assert.deepStrictEqual(splitStatements("   \n\t "), []);
const trigger = "create trigger t after insert on a begin update b set x = 1; update c set y = 2; end";
assert.strictEqual(splitStatements(trigger).length, 1);
assert.ok(isOnlyComments("-- x\n/* y */"));
assert.ok(!isOnlyComments("select 1"));

// --- the dialect is picked by database type, and an unknown type is conservative
assert.ok(dialectOf("MySQL").hashComment, "MySQL knows #");
assert.ok(!dialectOf("PostgreSQL").hashComment, "PostgreSQL does not");
assert.ok(dialectOf("PostgreSQL").dollarQuote, "PostgreSQL knows $tag$");
assert.ok(dialectOf("Cassandra").dollarQuote, "Cassandra knows $$");
assert.ok(dialectOf("Oracle").qQuote, "Oracle knows q''");
assert.ok(dialectOf("MySQL").backslashEscape);
assert.ok(!dialectOf("PostgreSQL").backslashEscape, "a bare backslash is literal in PostgreSQL");
assert.deepStrictEqual(dialectOf(undefined), dialectOf("Nope"), "an unknown type gets the conservative rules");
// the conservative rules never lose a statement
assert.deepStrictEqual(splitStatements("select ';' as sep;"), ["select ';' as sep"]);

// --- the runner must use this splitter, not a plain split on ';'
const runner = fs.readFileSync(path.join(root, "src/service/queryUnit.ts"), "utf8");
assert.ok(!/sql\.split\(\/;/.test(runner), "the runner does not split on a bare semicolon");
assert.match(runner, /splitStatements\(sql, connectionNode\.dbType\)/, "the runner passes the database type");

// --- placeholder styles: a database that cannot bind must say so, not guess
const { placeholderStyle, supportsBindParameters, placeholder } = requireTsDialect();
function requireTsDialect() {
    const { requireTs } = require("./testSetup");
    return requireTs("src/common/sqlDialect.js");
}
const expected = {
    MySQL: "question", DuckDB: "question",
    SQLite: "question", Cassandra: "question",
    PostgreSQL: "ordinal",
    Oracle: "colon",
    TDengine: "none", ClickHouse: "none", SqlServer: "none", ElasticSearch: "none", MongoDB: "none",
};
for (const [dbType, style] of Object.entries(expected)) {
    assert.strictEqual(placeholderStyle(dbType), style, `${dbType} placeholder style`);
}
assert.strictEqual(placeholderStyle("Redis"), "none", "an unknown type cannot bind");
assert.strictEqual(supportsBindParameters("PostgreSQL"), true);
assert.strictEqual(supportsBindParameters("ClickHouse"), false);
assert.strictEqual(placeholder("PostgreSQL", 0), "$1");
assert.strictEqual(placeholder("Oracle", 2), ":3");
assert.strictEqual(placeholder("MySQL", 5), "?");
assert.strictEqual(placeholder("ClickHouse", 0), null);

// The dialect per database type is checked against a live server by the regression run
// (each suite loads the dialect the type maps to and sends its own showTables/showColumns),
// and pinned here only through the placeholder table above.

console.log("sqlParser: statement splitting and per-database syntax");
