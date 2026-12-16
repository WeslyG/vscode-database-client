// Every database request has to end: with rows, or with an error that says what happened. Before
// the runner existed a driver that never called back left the grid's spinner up for ever and the
// connection claiming to be alive.
const assert = require("assert");
const { requireTs, vscodeStub } = require("./testSetup");

const channel = { lines: [], appendLine(line) { this.lines.push(line); }, show() {}, dispose() {} };
vscodeStub.window.createOutputChannel = () => channel;
let settings = { logLevel: "debug" };
vscodeStub.workspace.getConfiguration = () => ({ get: (key, fallback) => (key in settings ? settings[key] : fallback), update: async () => undefined });
const { Global } = requireTs("src/common/global.ts");
Global.context = { globalState: { get: () => undefined, update: async () => undefined }, workspaceState: { get: () => undefined, update: async () => undefined }, extensionUri: { fsPath: "/tmp" }, subscriptions: [], globalStorageUri: { fsPath: "/tmp/x" } };

const { QueryRunner, DEFAULT_QUERY_TIMEOUT_MS } = requireTs("src/service/connect/queryRunner.ts");
const { AvailabilityRegistry } = requireTs("src/service/connect/availability.ts");

const text = () => channel.lines.join("\n");

/** A connection whose driver answers, or does not. */
function fakeConnection(answer) {
    const calls = { ended: 0, queries: [] };
    return {
        calls,
        node: { host: "127.0.0.1", port: 3306, database: "demo" },
        query(sql, valuesOrCallback, maybeCallback) {
            const callback = typeof valuesOrCallback === "function" ? valuesOrCallback : maybeCallback;
            calls.queries.push(sql);
            answer(callback, sql);
        },
        end() { calls.ended += 1; this.ended = true; },
        isAlive() { return !this.ended; },
    };
}

(async () => {
    // --- a driver that never answers is an error, not a spinner that stays up
    {
        const connection = fakeConnection(() => { /* the server never answers */ });
        const started = Date.now();
        await assert.rejects(() => QueryRunner.run(connection, "select 1", { timeoutMs: 60, connectionKey: "row-1" }),
            /no answer within 0 s|no answer within/, "silence is an error");
        assert.ok(Date.now() - started < 2000, "and it does not wait longer than the bound");
        assert.strictEqual(connection.calls.ended, 1, "the session is dropped, so the next click is not queued behind it");
        assert.strictEqual(AvailabilityRegistry.get("row-1").state, "offline", "and the row says the connection is gone");
        assert.match(text(), /sql select 1 failed after/, "the failure is in the log with its time");
    }

    // --- a query can be stopped by the user
    {
        const connection = fakeConnection(() => { /* hangs */ });
        const pending = QueryRunner.run(connection, "select * from big", { timeoutMs: 5000, connectionKey: "row-2" });
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.strictEqual(QueryRunner.active("row-2").length, 1, "the running query is known");
        assert.strictEqual(QueryRunner.cancel("row-2"), true, "and can be cancelled");
        await assert.rejects(() => pending, /Cancelled by the user/, "the caller is told");
        assert.strictEqual(connection.calls.ended, 1, "the session is dropped");
        assert.strictEqual(QueryRunner.active("row-2").length, 0, "and nothing is left running");
        assert.strictEqual(QueryRunner.cancel("row-2"), false, "cancelling again does nothing");
    }

    // --- a query that answers is untouched, and a user query clears a red row
    {
        AvailabilityRegistry.markOffline("row-3", new Error("earlier failure"), 1, 0);
        const connection = fakeConnection((callback) => callback(null, [{ id: 1 }], [{ name: "id" }], 1));
        const outcome = await QueryRunner.run(connection, "select 1", { timeoutMs: 1000, connectionKey: "row-3", userInitiated: true });
        assert.deepStrictEqual(outcome.rows, [{ id: 1 }], "the rows come through");
        assert.strictEqual(outcome.total, 1, "and the total");
        assert.strictEqual(AvailabilityRegistry.get("row-3").state, "online", "a working query proves the connection works");
        assert.match(text(), /sql ok in \d+ms, 1 row\(s\)/, "the success is in the log");
    }

    // --- an error that is not about the session does not mark the row red
    {
        AvailabilityRegistry.markOnline("row-4");
        const connection = fakeConnection((callback) => callback(new Error("You have an error in your SQL syntax near 'slect'")));
        await assert.rejects(() => QueryRunner.run(connection, "slect 1", { timeoutMs: 1000, connectionKey: "row-4", userInitiated: true }),
            /SQL syntax/, "the server's reason comes through");
        assert.strictEqual(AvailabilityRegistry.get("row-4").state, "online", "a wrong statement is not a dead connection");
    }

    // --- a lost session is named, with the endpoint, and the row goes red
    {
        const connection = fakeConnection((callback) => callback(new Error("All host(s) tried for query failed (no host available)")));
        await assert.rejects(() => QueryRunner.run(connection, "select 1", { timeoutMs: 1000, connectionKey: "row-5" }),
            (error) => /No node answered at 127\.0\.0\.1:3306/.test(error.message) && /All host\(s\) tried/.test(error.message),
            "the message says where, and keeps the driver's words");
        assert.strictEqual(AvailabilityRegistry.get("row-5").state, "offline", "a lost session marks the row");
    }

    // --- a driver that throws instead of calling back is still an error
    {
        const connection = fakeConnection(() => { throw new Error("driver is not connected"); });
        await assert.rejects(() => QueryRunner.run(connection, "select 1", { timeoutMs: 1000 }), /driver is not connected/);
    }

    // --- the bound comes from the setting; 0 means "no limit"
    {
        settings = { logLevel: "debug" };
        assert.strictEqual(QueryRunner.timeoutMs(), DEFAULT_QUERY_TIMEOUT_MS, "the default is a long but real bound");
        settings = { logLevel: "debug", queryTimeoutMs: 1234 };
        assert.strictEqual(QueryRunner.timeoutMs(), 1234, "the setting is read");
        settings = { logLevel: "debug", queryTimeoutMs: 0 };
        assert.strictEqual(QueryRunner.timeoutMs(), 0, "zero disables it");
        const slow = fakeConnection((callback) => setTimeout(() => callback(null, []), 80));
        assert.deepStrictEqual((await QueryRunner.run(slow, "select 1", { timeoutMs: 0 })).rows, [], "a slow query with no bound is not cut off");
        settings = { logLevel: "debug" };
    }

    // --- the runner is what the query path uses, for the grid and for the tree
    {
        const fs = require("fs");
        const path = require("path");
        const root = path.resolve(__dirname, "..");
        const unit = fs.readFileSync(path.join(root, "src/service/queryUnit.ts"), "utf8");
        assert.match(unit, /QueryRunner\.run<T>\(connection, sql, \{ \.\.\.options, values \}\)/, "every internal statement goes through the runner");
        // Press the actual notification callback both before and after acquisition.
        requireTs("src/service/secretStore.ts");
        requireTs("src/model/database/connectionNode.ts");
        const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
        const { QueryUnit } = requireTs("src/service/queryUnit.ts");
        const { QueryPage } = requireTs("src/service/result/query.ts");
        const { sessionKey } = requireTs("src/service/sessionKey.ts");
        const { Progress } = requireTs("src/common/progress.ts");
        let cancel;
        Progress.run = (_title, task, options) => {
            assert.strictEqual(options.cancellable, true);
            cancel = options.onCancel;
            return task({ report() {} });
        };
        const node = { key: "grid", dbType: "MySQL" };
        const messages = [];
        QueryPage.send = async message => { messages.push(message); };
        for (const waiting of [true, false]) {
            const pending = Promise.withResolvers();
            const connection = fakeConnection(() => {});
            ConnectionManager.getConnection = () => pending.promise;
            const script = QueryUnit.runQuery("select 1; select 2;", node);
            if (!waiting) pending.resolve(connection);
            await new Promise(resolve => setImmediate(resolve));
            assert.strictEqual(QueryRunner.active(sessionKey(node)).length, waiting ? 0 : 1);
            cancel();
            await script;
            assert.match(messages.at(-1).res.message, /Cancelled/);
            pending.resolve(connection);
            await new Promise(resolve => setImmediate(resolve));
            assert.deepStrictEqual(connection.calls.queries, waiting ? [] : ["select 1"]);
            assert.strictEqual(connection.calls.ended, waiting ? 0 : 1);
        }
        assert.match(unit, /report\.report\(vscode\.l10n\.t\("Connecting to \{0\}…"/, "the connecting phase says what it is doing");
        const query = fs.readFileSync(path.join(root, "src/service/result/query.ts"), "utf8");
        assert.match(query, /on\('cancel'/, "the grid's Stop button reaches the runner");
        const app = fs.readFileSync(path.join(root, "src/vue/result/App.vue"), "utf8");
        assert.match(app, /v-if="table\.loading".*@click="cancelQuery"/, "and the button is only offered while something runs");
        assert.match(app, /vscodeEvent\.emit\("cancel"/, "the webview sends the message");
        const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
        assert.ok(pkg.contributes.configuration.properties["dbclient-config.queryTimeoutMs"], "the bound is a setting");
    }

    console.log("queryRunner: every request ends, can be stopped, and says which server it was talking to");
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
