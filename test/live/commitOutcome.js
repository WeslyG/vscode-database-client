// Run only against a disposable test/live fixture. Defaults to pg17.
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { requireTs } = require("../testSetup");
const suites = require("./suites");
requireTs("src/service/secretStore.ts");
requireTs("src/model/database/connectionNode.ts");
const { QueryUnit } = requireTs("src/service/queryUnit.ts");

async function main(key) {
    assert.ok(["pg17", "sqlite", "duckdb", "mysql84", "oracle23"].includes(key));
    const suite = suites[key];
    const Driver = requireTs(suite.module)[suite.export];
    const db = new Driver({ ...suite.node, dbType: suite.dbType, ...(suite.node.dbPath && { dbPath: ":memory:" }) });
    const run = async sql => (await QueryUnit.queryPromise(db, sql, false)).rows;
    const table = "edits_" + randomBytes(6).toString("hex");
    const deferred = ["pg17", "sqlite", "oracle23"].includes(key);
    const fk = deferred ? `, foreign key (ref_id) references ${table}(id) deferrable initially deferred` : "";
    const insert = (id, ref) => ({ sql: `insert into ${table} values (${id}, ${ref})` });
    const ids = async () => (await run(`select id from ${table} order by id`)).map(row => Number(row.id ?? row.ID));
    try {
        await new Promise((resolve, reject) => db.connect(error => error ? reject(error) : resolve()));
        if (key === "pg17") {
            for (const finish of ["commit", "/* finish */ COMMIT WORK", "-- finish\nEND TRANSACTION"]) {
                await run("begin");
                await assert.rejects(run("select 1/0"), /division by zero/i);
                await assert.rejects(run(finish), /rolled back/i);
            }
            console.log("pg17 reported an aborted transaction for commit, COMMIT WORK and END");
        }
        if (key === "oracle23") console.log(await run("select version_full from product_component_version"));
        const temp = key === "oracle23" ? "" : "temporary ";
        await run(`create ${temp}table ${table} (id int primary key, ref_id int${fk})`);
        try {
            assert.equal(await QueryUnit.runStatements(db, [insert(1, "null")]), true);
            assert.deepEqual(await ids(), [1]);
            if (deferred) {
                const bad = key === "pg17"
                    ? { sql: `insert into ${table} values ($1, $2)`, values: [2, 99] }
                    : insert(2, 99);
                await assert.rejects(QueryUnit.runStatements(db, [bad]), error => {
                    assert.doesNotMatch(error.message, /outcome unknown/i);
                    assert.match(error.message, /foreign key|ORA-02091/i);
                    return true;
                });
                assert.deepEqual(await ids(), [1]);
                console.log(key, "deferred foreign key rejected at COMMIT, only the valid row remains");
            }
            await assert.rejects(QueryUnit.runStatements(db, [insert(2, 1), insert(1, 1)]), /duplicate|unique|primary key|ORA-00001/i);
            assert.deepEqual(await ids(), [1]);
            assert.equal(await QueryUnit.runStatements(db, [insert(2, 1)]), true);
            assert.deepEqual(await ids(), [1, 2]);
            console.log(key, "committed, rolled back a duplicate batch and saved again");
        } finally {
            if (key === "oracle23") await run(`drop table ${table} purge`);
        }
    } finally {
        db.end();
    }
}

const args = process.argv.slice(2);
assert.ok(!args.length || (args.length === 2 && args[0] === "--only"));
main(args.length ? args[1] : "pg17").catch(error => { console.error(error); process.exitCode = 1; });
