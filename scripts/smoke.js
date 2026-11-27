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
// Environment:
//   SMOKE_SQL2  statement(s) that create data, run before SMOKE_SQL
//   SMOKE_SQL   statement that reads it back
//
// Exits 0 when every step passed, 1 otherwise, and prints one line per step so the
// output can be pasted into tested.md.

const path = require("path");
process.chdir(path.resolve(__dirname, ".."));

// Plain relative requires: this file is either bundled with esbuild (which resolves
// the TypeScript and the @/ aliases) or run with the .ts require hook from
// test/testSetup.js. Require order matters: node.ts and treeDataProvider.ts form a
// cycle, and loading a node subclass first is what breaks it cleanly under CommonJS.
const { Global } = require("../src/common/global.ts");
require("../src/model/database/connectionNode.ts");
const { DbTreeDataProvider } = require("../src/provider/treeDataProvider.ts");
const { ConnectionManager } = require("../src/service/connectionManager.ts");
const { QueryUnit } = require("../src/service/queryUnit.ts");
const { DatabaseCache } = require("../src/service/common/databaseCache.ts");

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
            results.push({ name, ok: true, ms: Date.now() - startedAt });
            console.log(`ok    ${name}${detail ? " — " + detail : ""} (${Date.now() - startedAt}ms)`);
        } catch (error) {
            const message = error && error.message ? error.message : String(error);
            results.push({ name, ok: false, ms: Date.now() - startedAt });
            console.log(`FAIL  ${name} — ${message}`);
        }
    })();
}

/** queryPromise resolves to { rows, fields, total }, but some paths return an array. */
function namesOf(result) {
    const rows = Array.isArray(result) ? result : (result && result.rows) || [];
    return rows.map((row) => (Array.isArray(row) ? row[0] : Object.values(row)[0]));
}

function firstCell(result) {
    const names = namesOf(result);
    return names.length ? String(names[0]) : "";
}

async function main() {
    const context = fakeContext();
    Global.context = context;
    DatabaseCache.initCache();

    const key = `smoke-${Date.now()}`;
    const connection = {
        host: "127.0.0.1",
        user: "",
        password: "",
        dbType,
        name: `smoke-${dbType}`,
        connectTimeout: 15000,
        ...options,
    };
    await context.globalState.update("dbclient.connections", { [key]: connection });

    // the provider builds the same node subclass the tree would
    const provider = new DbTreeDataProvider(context, "dbclient.connections");
    let node;
    await step("build node", async () => {
        const nodes = await provider.getChildren();
        node = nodes.find((candidate) => candidate.key == key);
        if (!node) throw new Error("connection did not show up in the tree");
        return `${node.constructor.name}`;
    });
    if (!node) return finish();

    // SSH is a file browser, not a database: it has no ConnectionManager entry and
    // talks to the server through ClientManager, which the tree expansion exercises
    const isFileBrowser = dbType == "SSH";

    let alive;
    if (!isFileBrowser) {
        await step("connect", async () => {
            alive = await ConnectionManager.getConnection(node);
            return `${dbType} ${node.host || node.dbPath || ""}${node.port ? ":" + node.port : ""}`;
        });
        if (!alive) return finish();

        await step("ping", async () => {
            if (!(await alive.isAlive())) throw new Error("isAlive() returned false");
            return "alive";
        });
    }

    if (process.env.SMOKE_SQL2 && !isFileBrowser) {
        await step("write", async () => {
            await QueryUnit.queryPromise(alive, process.env.SMOKE_SQL2, false);
            return "ok";
        });
    }

    if (process.env.SMOKE_SQL && !isFileBrowser) {
        await step("read", async () => {
            return firstCell(await QueryUnit.queryPromise(alive, process.env.SMOKE_SQL, false)) || "(empty)";
        });
    }

    // what the user sees when expanding the connection in the tree
    await step("expand in tree", async () => {
        const children = await node.getChildren();
        const labels = children.slice(0, 6).map((child) => child.label || child.name || "?");
        return `${children.length}: ${labels.join(", ")}`;
    });

    // one level deeper: collections, keys, topics, queues, indices
    await step("expand one level deeper", async () => {
        const children = await node.getChildren();
        if (!children.length) return "nothing to expand";
        const grandchildren = await children[0].getChildren();
        const labels = grandchildren.slice(0, 6).map((child) => child.label || child.name || "?");
        return `${children[0].label || "?"} → ${grandchildren.length}: ${labels.join(", ")}`;
    });

    if (process.env.SMOKE_SQL) {
        await step("list databases", async () => {
            const sql = node.dialect && node.dialect.showDatabases();
            if (!sql) return "not supported by this dialect";
            const names = namesOf(await QueryUnit.queryPromise(alive, sql, false));
            return `${names.length}: ${names.slice(0, 6).join(", ")}`;
        });

        await step("list tables", async () => {
            if (!node.dialect) return "not supported by this dialect";
            let sql;
            try {
                sql = node.dialect.showTables(options.schema || options.database || node.schema || "");
            } catch (error) {
                // a dialect without tables (MongoDB) says so by throwing
                return `not supported by this dialect (${error.message})`;
            }
            if (!sql) return "not supported by this dialect";
            const names = namesOf(await QueryUnit.queryPromise(alive, sql, false));
            return `${names.length}: ${names.slice(0, 6).join(", ")}`;
        });
    }

    try {
        alive && alive.end && alive.end();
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
