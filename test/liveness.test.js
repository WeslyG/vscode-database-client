// A connection flag is not evidence that the server is there. Measured on a paused MongoDB,
// isAlive() said true for the whole 15.5 s the driver took to notice, and 13 of 17 connectors only
// had that flag. The panel's death watch judged rows by it, so a dead connection stayed green.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, vscodeStub } = require("./testSetup");

const channel = { lines: [], appendLine(line) { this.lines.push(line); }, show() {}, dispose() {} };
vscodeStub.window.createOutputChannel = () => channel;
vscodeStub.workspace.getConfiguration = () => ({ get: (key, fallback) => (key === "logLevel" ? "debug" : fallback), update: async () => undefined });
requireTs("src/provider/treeDataProvider.ts"); // node.ts sits in a module cycle, load it as the extension does
const { Global } = requireTs("src/common/global.ts");
Global.context = { globalState: { get: () => undefined, update: async () => undefined }, workspaceState: { get: () => undefined, update: async () => undefined }, extensionUri: { fsPath: "/tmp" }, subscriptions: [], globalStorageUri: { fsPath: "/tmp/x" } };

const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const { IConnection } = requireTs("src/service/connect/connection.ts");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

/** A connection whose probe does whatever the test needs. */
function fakeConnection(probe, alive = true) {
    const connection = Object.create(IConnection.prototype);
    connection.dead = false;
    connection.connected = true;
    connection.calls = 0;
    connection.isAlive = () => alive;
    connection.probe = async () => {
        connection.calls += 1;
        return probe(connection);
    };
    connection.end = () => { connection.connected = false; };
    return connection;
}

/** Put a connection in the manager's table the way connectOnce would. */
function install(key, connection) {
    ConnectionManager.sessions.set(key, { key, profile: key, rows: new Set([key]), connection });
}

(async () => {
    // --- nothing open is not death
    assert.strictEqual(await ConnectionManager.probe("nobody-home"), undefined,
        "a row that was never opened must not be judged");

    // --- a real answer is taken, and cached: the panel repaints every 15 s
    {
        const connection = fakeConnection(async () => false);
        install("row-a", connection);
        assert.strictEqual(await ConnectionManager.probe("row-a"), false, "the server's silence is the answer");
        assert.strictEqual(await ConnectionManager.probe("row-a"), false, "and it is remembered");
        assert.strictEqual(connection.calls, 1, "one probe, not one per repaint");
    }

    // --- a probe that never answers is bounded: the caller must not wait for it
    {
        const connection = fakeConnection(() => new Promise(() => { /* the server is silent */ }));
        install("row-b", connection);
        const started = Date.now();
        assert.strictEqual(await ConnectionManager.probe("row-b", { timeoutMs: 80 }), false,
            "a silent server is dead for our purposes");
        assert.ok(Date.now() - started < 2000, "and the bound is what stopped it");
        assert.match(channel.lines.join("\n"), /probe failed: ETIMEDOUT/, "the reason is in the log");
        assert.doesNotMatch(channel.lines.join("\n"), /row-b/);
    }

    // --- a probe that throws is dead, not an exception in the panel
    {
        const connection = fakeConnection(async () => { throw new Error("socket is gone"); });
        install("row-c", connection);
        assert.strictEqual(await ConnectionManager.probe("row-c"), false, "an error is a no");
    }

    // --- concurrent asks share one probe: a repaint burst must not become a burst of requests
    {
        const connection = fakeConnection(async () => { await new Promise((r) => setTimeout(r, 40)); return true; });
        install("row-d", connection);
        const answers = await Promise.all([ConnectionManager.probe("row-d"), ConnectionManager.probe("row-d"), ConnectionManager.probe("row-d")]);
        assert.deepStrictEqual(answers, [true, true, true], "every caller gets the answer");
        assert.strictEqual(connection.calls, 1, "and they share one probe");
    }

    // --- a closed connection has nothing to report, and its old answer is forgotten
    {
        const connection = fakeConnection(async () => false);
        install("row-e", connection);
        assert.strictEqual(await ConnectionManager.probe("row-e"), false);
        ConnectionManager.close("row-e");
        assert.strictEqual(await ConnectionManager.probe("row-e"), undefined, "a closed row is not a dead row");
    }

    // --- the base class answers with the flag, so a local file needs nothing
    {
        const connection = Object.create(IConnection.prototype);
        connection.dead = false;
        connection.connected = true;
        assert.strictEqual(await connection.probe(), true, "the base probe is the flag");
        connection.connected = false;
        assert.strictEqual(await connection.probe(), false);
    }

    // --- every engine that can be asked is asked; the two local files say why they are not
    {
        const engines = {
            "src/service/connect/mongoConnection.ts": /topology/,
            "src/service/connect/redisConnection.ts": /status/,
            "src/service/connect/cassandraConnection.ts": /getConnectedHosts/,
            "src/service/connect/mssqlConnection.ts": /hasConnection/,
        };
        for (const [file, syncCheck] of Object.entries(engines)) {
            const source = read(file);
            assert.match(source, /isAlive\(\): boolean/, `${file}: a real liveness check, not only the flag`);
            assert.match(source, syncCheck, `${file}: the check reads the driver's own state`);
            assert.match(source, /async probe\(\)/, `${file}: and a probe that asks the server`);
        }
        const probed = ["es", "clickHouse", "neo4j", "etcd", "kafka", "rabbitmq", "tdengine", "zookeeper"];
        for (const engine of probed) {
            assert.match(read(`src/service/connect/${engine}Connection.ts`), /async probe\(\)/,
                `${engine}: has no sync state, so it must have a probe`);
        }
        for (const local of ["sqlite", "duckdb"]) {
            const source = read(`src/service/connect/${local}Connection.ts`);
            assert.match(source, /local file: there is no server to ask/,
                `${local}: the missing probe is a decision, not an oversight`);
        }
        const pool = read("src/service/connect/pool/connectionPool.ts");
        assert.match(pool, /hasConnection\(\): boolean/, "the pool can say whether a socket survived");
    }

    // --- the panel's death watch asks instead of trusting the flag
    {
        const view = read("src/provider/connectionListView.ts");
        assert.match(view, /ConnectionManager\.probe\(key\)/, "the watch probes the open connections");
        assert.match(view, /probed === false/, "and only a real 'no' turns a row red");
        assert.match(view, /this\.probing/, "one probe round at a time");
        assert.match(view, /must not turn red on its own/, "and nothing open is not death");
    }

    console.log("liveness: a dead server is detected by asking it, not by trusting a flag");
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
