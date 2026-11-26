#!/usr/bin/env node
// Smoke test for one database connection, driven through the extension's own service
// layer: the same code path the tree uses, minus VS Code.
//
//   node scripts/smoke.js <dbType> [json-options]
//
// Examples:
//   node scripts/smoke.js SQLite '{"dbPath":"/tmp/x.db"}'
//   node scripts/smoke.js PostgreSQL '{"host":"127.0.0.1","port":5432,"user":"u","password":"p"}'
//
// Exits 0 when every step passed, 1 otherwise, and prints one line per step so the
// output can be pasted into tested.md.

const path = require("path");
process.chdir(path.resolve(__dirname, ".."));

const { requireTs } = require("../test/testSetup");
// require order matters: node.ts and treeDataProvider.ts form a cycle, and loading a
// node subclass first is what breaks it cleanly under CommonJS
const { Global } = requireTs("src/common/global.ts");
requireTs("src/model/database/connectionNode.ts");
const { NodeUtil } = requireTs("src/model/nodeUtil.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const { QueryUnit } = requireTs("src/service/queryUnit.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { ServiceManager } = requireTs("src/service/serviceManager.ts");

const dbType = process.argv[2];
const options = process.argv[3] ? JSON.parse(process.argv[3]) : {};

if (!dbType) {
    console.error("usage: node scripts/smoke.js <dbType> [json-options]");
    process.exit(2);
}

function fakeContext() {
    const global = new Map();
    return {
        globalState: {
            get: (key, fallback) => (global.has(key) ? global.get(key) : fallback),
            update: async (key, value) => { global.set(key, value); },
        },
        workspaceState: { get: (_k, d) => d, update: async () => {} },
        global,
        subscriptions: [],
        extensionPath: path.resolve(__dirname, ".."),
        secrets: {
            get: async () => undefined,
            store: async () => {},
            delete: async () => {},
            keys: async () => [],
        },
    };
}

const results = [];
function step(name, fn) {
    return (async () => {
        const startedAt = Date.now();
        try {
            const detail = await fn();
            results.push({ name, ok: true, ms: Date.now() - startedAt, detail });
            console.log(`ok    ${name}${detail ? " — " + detail : ""} (${Date.now() - startedAt}ms)`);
        } catch (error) {
            const message = error && error.message ? error.message : String(error);
            results.push({ name, ok: false, ms: Date.now() - startedAt, detail: message });
            console.log(`FAIL  ${name} — ${message}`);
        }
    })();
}

/** queryPromise resolves to { rows, fields, total }, but some paths return an array. */
function namesOf(result) {
    const rows = Array.isArray(result) ? result : (result && result.rows) || [];
    return rows.map((row) => (Array.isArray(row) ? row[0] : Object.values(row)[0]));
}

/** Rows come back in driver specific shapes; keep only the first cell for display. */
function firstCell(result) {
    const row = Array.isArray(result) ? result[0] : (result && result.rows ? result.rows[0] : result);
    if (!row) return "";
    if (Array.isArray(row)) return String(row[0]);
    const values = Object.values(row);
    return values.length ? String(values[0]) : "";
}

async function main() {
    Global.context = fakeContext();
    DatabaseCache.initCache();

    const node = NodeUtil.of({
        host: "127.0.0.1",
        port: 0,
        user: "",
        password: "",
        dbType,
        name: `smoke-${dbType}`,
        key: "smoke",
        connectionKey: "dbclient.connections",
        connectTimeout: 15000,
        ...options,
    });
    node.context = Global.context.globalState;
    node.dialect = ServiceManager.getDialect(node.dbType);

    let connection;
    await step("connect", async () => {
        connection = await ConnectionManager.getConnection(node);
        return `${dbType} ${node.host || node.dbPath || ""}`;
    });

    if (!connection) {
        finish();
        return;
    }

    await step("ping", async () => {
        const alive = await connection.isAlive();
        if (!alive) throw new Error("isAlive() returned false");
        return "alive";
    });

    if (process.env.SMOKE_SQL2) {
        await step("write", async () => {
            await QueryUnit.queryPromise(connection, process.env.SMOKE_SQL2, false);
            return "ok";
        });
    }

    if (process.env.SMOKE_SQL) {
        await step("query", async () => {
            const result = await QueryUnit.queryPromise(connection, process.env.SMOKE_SQL, false);
            return firstCell(result);
        });
    }

    // the dialect returns SQL, so running it exercises the real path the tree uses
    await step("list databases", async () => {
        const sql = node.dialect.showDatabases();
        if (!sql) return "not supported by this dialect";
        const names = namesOf(await QueryUnit.queryPromise(connection, sql, false));
        return `${names.length}: ${names.slice(0, 6).join(", ")}`;
    });

    await step("list tables", async () => {
        // most dialects want the schema here, a few want the database name
        const sql = node.dialect.showTables(options.schema || options.database || node.schema || "");
        if (!sql) return "not supported by this dialect";
        const names = namesOf(await QueryUnit.queryPromise(connection, sql, false));
        return `${names.length}: ${names.slice(0, 6).join(", ")}`;
    });

    try {
        connection.end?.();
    } catch (ignored) {
        // a driver without end() is fine
    }
    finish();
}

function finish() {
    const failed = results.filter((result) => !result.ok);
    console.log("");
    console.log(`${results.length - failed.length}/${results.length} steps passed`);
    process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
