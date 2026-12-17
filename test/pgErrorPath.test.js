// A failing statement must be reported once, to whoever asked. Reporting it through the
// callback and then through an "error" event nobody subscribed to threw
// ERR_UNHANDLED_ERROR and took the extension host down: one typo in a query was enough.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root, requireTs } = require("./testSetup");

const source = fs.readFileSync(path.join(root, "src/service/connect/postgreSqlConnection.ts"), "utf8");

const branch = source.slice(source.indexOf("if (err) {"), source.indexOf("} else if (!callback) {"));
// the ordering itself lives in answerError now, and its behaviour is covered by
// connectSupport.test.js; here it is enough that the branch goes through it
assert.match(branch, /answerError\(event, callback, err/, "the error is delivered through the shared path");
assert.ok(!/this\.end\(\)/.test(branch), "a bad statement does not close the connection");

const connect = source.slice(source.indexOf("connect(callback"), source.indexOf("enum TypeId"));
assert.match(connect, /on\("error", \(\) => this\.end\(\)\)/, "the client listeners are bound");
assert.match(connect, /this\.client\?\.end\(\)/, "closing twice is safe");

// A rejected write has no result packet. Don't inspect its fields or drop
// the socket before a later successful RETURNING can use the same session.
const { PostgreSqlConnection } = requireTs("src/service/connect/postgreSqlConnection.ts");
const failure = new Error("duplicate key");
class Fixture extends PostgreSqlConnection {
    createClient() {
        return { query(sql, done) {
            setImmediate(() => {
                if (sql.includes("(1)")) done(failure);
                else done(null, { command: "INSERT", fields: [{ name: "id" }], rows: [{ id: 2 }], rowCount: 1 });
            });
        } };
    }
}
const db = new Fixture({});
const answers = [];
const watchdog = setTimeout(() => { throw Error("Missing PostgreSQL reply"); }, 3000);
db.query("insert into t values (1) returning id", error => answers.push(error));
db.query("insert into t values (2) returning id", (error, rows) => {
    clearTimeout(watchdog);
    assert.ifError(error);
    assert.deepStrictEqual(answers, [failure]);
    assert.ok(!db.dead);
    assert.deepStrictEqual(rows, [{ id: 2 }]);
    console.log("pgErrorPath: a query error is reported once and the next RETURNING succeeds");
});

class Aborted extends PostgreSqlConnection {
    createClient() {
        return { query(sql, done) {
            const rollback = { command: "ROLLBACK", fields: [], rows: [] };
            done(null, sql.startsWith("select") ? [{ command: "SELECT", fields: [], rows: [] }, rollback] : rollback);
        } };
    }
}
const aborted = new Aborted({});
for (const sql of ["commit", "ComMiT work;", "-- lead\n /* outer /* nested */ more */ END TRANSACTION AND CHAIN", "select 1; /* reason */ commit;"]) {
    aborted.query(sql, error => assert.match(error?.message || "", /rolled back/i, sql));
}
for (const sql of ["/* COMMIT */ ROLLBACK", "abort", "select 'commit'; rollback work"]) {
    aborted.query(sql, error => assert.ifError(error));
}
