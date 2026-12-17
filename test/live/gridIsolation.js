// Run only against the corresponding disposable test/live fixture.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { requireTs } = require("../testSetup");
const suites = require("./suites");
requireTs("src/service/secretStore.ts");
const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
const { SchemaNode } = requireTs("src/model/database/schemaNode.ts");
const { Global } = requireTs("src/common/global.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const state = { get: (_, fallback) => fallback, async update() {} };
Global.context = { globalState: state, workspaceState: state, extensionPath: __dirname };
DatabaseCache.initCache();
const { QueryUnit } = requireTs("src/service/queryUnit.ts");

async function main(key) {
    assert.ok(["pg17", "mysql84", "sqlite", "duckdb"].includes(key));
    const suite = suites[key];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbclient-grid-"));
    const options = { ...suite.node, dbType: suite.dbType };
    if (options.dbPath) options.dbPath = path.join(dir, "grid.db");
    const root = new ConnectionNode("grid", options);
    const node = options.dbPath ? root : new SchemaNode(key === "pg17" ? "public" : suite.database, root);
    const reader = new (requireTs(suite.module)[suite.export])(options);
    const table = "grid_" + randomBytes(6).toString("hex");
    const read = async sql => (await QueryUnit.queryPromise(reader, sql, false)).rows;
    const values = async () => (await read(`select v from ${table} order by id`)).map(row => Number(row.v));
    const save = () => QueryUnit.saveGrid(node, [{ sql: `update ${table} set v=21 where id=2` }]);
    try {
        await new Promise((resolve, reject) => reader.connect(error => error ? reject(error) : resolve()));
        await read(`create table ${table} (id int primary key, v int)`);
        try {
            await read(`insert into ${table} values (1,10),(2,20)`);
            await node.execute("begin");
            await node.execute(`update ${table} set v=11 where id=1`);
            assert.deepEqual(await values(), [10, 20]);
            if (key === "sqlite") await assert.rejects(save(), /locked|busy/i);
            else assert.equal(await save(), true);
            assert.equal(ConnectionManager.sessions.size, 1);
            await node.execute("rollback");
            assert.deepEqual(await values(), [10, key === "sqlite" ? 20 : 21]);
            if (key === "sqlite") assert.equal(await save(), true);
            assert.deepEqual(await values(), [10, 21]);
            console.log(key, "grid save did not commit the editor's transaction and released its session");
        } finally {
            ConnectionManager.removeConnection(node.getConnectId());
            await read(`drop table ${table}`);
        }
    } finally {
        reader.end();
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

assert.equal(process.argv[2], "--only");
main(process.argv[3]).catch(error => { console.error(error); process.exitCode = 1; });
