// Sorting a grid rewrites the statement that produced it. The old rewrite was four regexes, and
// two of them could hit text that is not a clause: a semicolon inside a literal, a LIMIT inside a
// subquery. These cases are those two, plus the ordinary ones the grid actually uses.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root, requireTs } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const loadSortSql = () => {
    const source = read(path.join("src", "vue", "result", "util", "sortSql.js"))
        .replace(/^export default \{[\s\S]*?\};$/m, "")
        .replace(/^export /gm, "");
    return new Function(`${source}; return { sortSqlOf };`)();
};
const { sortSqlOf } = loadSortSql();
const { wrapByDb } = requireTs("src/common/wrapper.js");

// --- the ordinary cases
{
    assert.strictEqual(sortSqlOf("select * from t", "id", "asc"), "select * from t ORDER BY id asc;");
    assert.strictEqual(sortSqlOf("select * from t;", "id", "desc"), "select * from t ORDER BY id desc;");
    assert.strictEqual(sortSqlOf("select *\nfrom t\n", "id", "asc"), "select * from t ORDER BY id asc;");
    // an existing ORDER BY is replaced, not stacked
    assert.strictEqual(
        sortSqlOf("select * from t order by name desc", "id", "asc"),
        "select * from t ORDER BY id asc;"
    );
    assert.strictEqual(
        sortSqlOf("select * from t ORDER BY name DESC, other", "id", "asc"),
        "select * from t ORDER BY id asc;"
    );
}

// --- the LIMIT stays last, where SQL requires it
{
    assert.strictEqual(
        sortSqlOf("select * from t limit 10", "id", "desc"),
        "select * from t ORDER BY id desc limit 10;"
    );
    assert.strictEqual(
        sortSqlOf("select * from t order by name limit 10 offset 5", "id", "asc"),
        "select * from t ORDER BY id asc limit 10 offset 5;"
    );
    assert.strictEqual(
        sortSqlOf("select * from t LIMIT 10 OFFSET 5", "id", "asc"),
        "select * from t ORDER BY id asc LIMIT 10 OFFSET 5;"
    );
    assert.strictEqual(
        sortSqlOf("select * from t offset 20 rows fetch next 10 rows only", "id", "asc"),
        "select * from t ORDER BY id asc offset 20 rows fetch next 10 rows only;"
    );
}

// --- a semicolon inside a literal is not the end of the statement
{
    assert.strictEqual(
        sortSqlOf("select 'a;b' as s from t", "id", "asc"),
        "select 'a;b' as s from t ORDER BY id asc;",
        "the literal keeps its semicolon"
    );
    assert.strictEqual(
        sortSqlOf("select 'it''s; fine' from t;", "id", "desc"),
        "select 'it''s; fine' from t ORDER BY id desc;",
        "a doubled quote inside the literal is understood"
    );
    // a trailing line comment is dropped: keeping it would comment out the ORDER BY that follows
    assert.strictEqual(
        sortSqlOf("select * from t -- done; really\n", "id", "asc"),
        "select * from t ORDER BY id asc;"
    );
    assert.strictEqual(
        sortSqlOf("select * from t /* block; note */", "id", "desc"),
        "select * from t /* block; note */ ORDER BY id desc;",
        "a block comment is not a statement end"
    );
}

// --- a subquery keeps its own LIMIT and ORDER BY
{
    assert.strictEqual(
        sortSqlOf("select * from (select * from t limit 5) x", "id", "asc"),
        "select * from (select * from t limit 5) x ORDER BY id asc;",
        "the inner LIMIT stays inside the subquery"
    );
    assert.strictEqual(
        sortSqlOf("select * from (select * from t order by a) x", "id", "desc"),
        "select * from (select * from t order by a) x ORDER BY id desc;",
        "the inner ORDER BY stays where it is"
    );
    assert.strictEqual(
        sortSqlOf("select * from (select * from t order by a) x limit 3", "id", "asc"),
        "select * from (select * from t order by a) x ORDER BY id asc limit 3;",
        "only the outer LIMIT moves"
    );
}

// --- identifiers are quoted for the dialect
{
    const mysql = (name) => wrapByDb(name, "MySQL");
    assert.strictEqual(sortSqlOf("select * from t", "order", "asc", mysql), "select * from t ORDER BY `order` asc;");
    const pg = (name) => wrapByDb(name, "PostgreSQL");
    assert.strictEqual(sortSqlOf("select * from t", "id", "asc", pg), 'select * from t ORDER BY "id" asc;');
    // without a wrapper the field is used as given
    assert.strictEqual(sortSqlOf("select * from t", "id", "asc"), "select * from t ORDER BY id asc;");
}

// --- nothing to sort
{
    assert.strictEqual(sortSqlOf("", "id", "asc"), "");
    assert.strictEqual(sortSqlOf("select 1", "", "asc"), "");
    assert.strictEqual(sortSqlOf("select 1", "id", ""), "");
}

// --- the page delegates instead of rewriting SQL with regexes
{
    const app = read(path.join("src", "vue", "result", "App.vue"));
    assert.ok(!/replace\(\/\\s\?\(limit/.test(app), "App.vue no longer has the LIMIT regex");
    assert.match(app, /sortSqlOf\(this\.result\.sql/, "it calls the module");
}

console.log("resultSortSql: literals, comments, subqueries, LIMIT placement and dialect quoting");
