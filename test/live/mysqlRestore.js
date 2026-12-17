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
const dump = requireTs("src/service/dump/mysql/main.ts").default;

async function main() {
    const suite = suites.mysql84;
    const root = new ConnectionNode("restore", { ...suite.node, dbType: suite.dbType });
    const node = new SchemaNode(suite.database, root);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbclient-restore-"));
    const table = "restore_" + randomBytes(6).toString("hex");
    const file = path.join(dir, "sample.sql");
    const read = () => node.execute(`select id, x, y, hidden, hex(bits) as bits, hex(wide) as wide, note from ${table} order by id`);
    try {
        await node.execute(`create table ${table} (id int primary key, x int as (id*2) virtual,
            y int as (id+1) stored, hidden int invisible, bits bit(16), wide bit(63), note varchar(50)) charset=utf8mb4`);
        try {
            await node.execute(`insert into ${table} (id, hidden, bits, wide, note) values
                (1,5,0xABCD,0x7AFF00000000BEEF,'учёт🦆'),(2,0,0x0001,null,'')`);
            const before = await read();
            assert.equal(before[0].note, "учёт🦆");
            await dump({ dump: { tables: [table] }, dumpToFile: file }, node);
            await node.execute(fs.readFileSync(file, "utf8"));
            assert.deepEqual(await read(), before);
            console.log("mysql84 restored generated, invisible, BIT and utf8mb4 values");
            for (const kind of ["procedure", "function"]) {
                const name = kind + "_" + table;
                const body = kind === "function" ? "returns int deterministic return 73" : "select 73 as n";
                const check = async () => {
                    const rows = await node.execute(kind === "function" ? `select ${name}() as n` : `call ${name}()`);
                    const value = (kind === "function" ? rows[0] : rows[0][0]).n;
                    assert.equal(String(value), "73");
                };
                await node.execute(`create ${kind} ${name}() ${body}`);
                try {
                    await check();
                    await dump({ dump: { [kind + "List"]: [name] }, dumpToFile: file }, node);
                    await node.execute(`drop ${kind} ${name}`);
                    await node.execute(fs.readFileSync(file, "utf8"));
                    await check();
                    console.log("mysql84 restored a standalone " + kind + " and returned 73");
                } finally {
                    await node.execute(`drop ${kind} if exists ${name}`);
                }
            }
        } finally {
            await node.execute(`drop table if exists ${table}`);
        }
    } finally {
        ConnectionManager.removeConnection(node.getConnectId());
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
