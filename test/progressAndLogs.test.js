// Two promises to the user: anything long shows itself on the right, and anything that failed
// can be explained afterwards from a log the user can switch on.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, vscodeStub, root } = require("./testSetup");

const notifications = [];
vscodeStub.window.withProgress = (options, task) => {
    const record = { options, messages: [], increments: [] };
    notifications.push(record);
    const progress = { report({ message, increment }) { if (message !== undefined) { record.messages.push(message); } if (increment !== undefined) { record.increments.push(increment); } } };
    return Promise.resolve(task(progress, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) }));
};
const channel = { lines: [], appendLine(line) { this.lines.push(line); }, show() { this.shown = true; }, dispose() {} };
vscodeStub.window.createOutputChannel = () => channel;
let settings = { logLevel: "off" };
vscodeStub.workspace.getConfiguration = () => ({ get: (key, fallback) => (key in settings ? settings[key] : fallback), update: async () => undefined });
const dialogs = [];
vscodeStub.window.showErrorMessage = (message, ...actions) => {
    dialogs.push({ message, actions });
    return Promise.resolve(undefined);
};

const { Console } = requireTs("src/common/Console.ts");
const { Progress, formatBytes } = requireTs("src/common/progress.ts");
const { Global } = requireTs("src/common/global.ts");

const saved = { globalState: { get: (_, fallback) => fallback, update: async () => undefined }, workspaceState: { get: () => undefined, update: async () => undefined } };
Global.context = { ...saved, extensionPath: root, extensionUri: { fsPath: root }, subscriptions: [], globalStorageUri: { fsPath: "/tmp/x" } };

const text = () => channel.lines.join("\n");

(async () => {
    requireTs("src/service/secretStore.ts");
    const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
    const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
    const { ViewManager } = requireTs("src/common/viewManager.ts");
    const { QueryUnit } = requireTs("src/service/queryUnit.ts");
    const { AvailabilityRegistry } = requireTs("src/service/connect/availability.ts");
    const uri = "postgres://user:uri-secret@host/db";
    requireTs("src/service/common/databaseCache.ts").DatabaseCache.initCache();
    const node = new ConnectionNode("private-key", { dbType: "MySQL", name: uri });
    const messages = [];
    const actions = {};
    ViewManager.createWebviewPanel = option => {
        option.eventHandler({
            panel: {},
            on(type, fn) { actions[type] = fn; return this; },
            emit(type, res) { messages.push({ type, res }); },
        });
        actions.init();
    };
    const session = {
        query(sql, values, callback) {
            if (!callback) callback = values;
            if (sql.includes("bad")) {
                const failure = new Error(`syntax error near ${sql}, ${uri}, bind-secret`);
                failure.code = "ER_PARSE_ERROR";
                callback(failure);
            } else callback(null, [{ x: 1 }], [{ name: "x" }]);
        },
        withTransaction: task => task(session),
    };
    ConnectionManager.getConnection = async () => session;
    for (const logLevel of ["info", "error", "off", "debug"]) {
        channel.lines.length = 0;
        settings = { logLevel };
        const good = "select 'dummy-value' as x";
        const bad = "select bad('dummy-value', 'password-secret')";
        await QueryUnit.queryPromise(session, good);
        assert.equal(text().includes("dummy-value"), false, `successful query at ${logLevel}: ${text()}`);
        await assert.rejects(QueryUnit.queryPromise(session, bad), /syntax error near/);
        await QueryUnit.runQuery(good, node);
        await QueryUnit.runQuery(bad, node);
        assert.equal(messages.at(-1).type, "ERROR");
        assert.match(messages.at(-1).res.message, /syntax error near/);
        if (logLevel === "off") assert.equal(text(), "");
        const sql = "select bad('<b>literal</b> & &lt;')";
        await requireTs("src/service/result/query.ts").QueryPage.send({
            connection: node, type: "DATA", res: { sql, data: [], fields: [] },
        });
        const { resultId } = messages.at(-1).res;
        await actions.next({ resultId, sql, pageNum: 2, pageSize: 5 });
        assert.equal(messages.at(-1).type, "ERROR");
        assert.ok(messages.at(-1).res.message.includes("<b>literal</b> & &lt;"));
        await actions.saveModify({ resultId, statements: [{ sql: "update bad set x=?", values: ["bind-secret"] }] });
        assert.equal(messages.at(-1).type, "updateFail");
        assert.match(dialogs.at(-1).message, /Save failed: syntax error near/);
        const error = Object.assign(new Error("dummy-value"), { code: "ER_BAD\npassword-secret" });
        Console.error(error);
        assert.equal(Console.errorCode({ code: "ER_PASSWORD_SECRET" }), "UNKNOWN");
        assert.equal(Console.errorCode({ code: "42P01" }), "42P01");
        Console.detail("failure", { error });
        AvailabilityRegistry.markOffline(uri, error, 1);
        AvailabilityRegistry.clear(uri);
        assert.doesNotMatch(text(), /dummy-value|syntax error|password-secret|bind-secret|private-key|uri-secret/, logLevel);
        if (logLevel !== "off") assert.match(text(), /query failed after \d+ms: ER_PARSE_ERROR/);
        if (["info", "debug"].includes(logLevel)) assert.match(text(), /query took \d+ms/);
        if (logLevel === "debug") assert.match(text(), /1 bind/);
    }

    // The built-in driver has a different code from sqlite3.
    const { SqliteConnection } = requireTs("src/service/connect/sqliteConnection.ts");
    const sqlite = new SqliteConnection({ dbPath: ":memory:" });
    channel.lines.length = 0;
    settings = { logLevel: "error" };
    try {
        await assert.rejects(QueryUnit.queryPromise(sqlite, 'select * from "dummy-value"'), /no such table/);
        assert.doesNotMatch(text(), /dummy-value/);
        assert.match(text(), /query failed after \d+ms: ERR_SQLITE_ERROR/);
    } finally {
        sqlite.end();
    }

    // --- progress: the notification is on the right and carries what the task says
    notifications.length = 0;
    settings = { logLevel: "info" };
    const result = await Progress.run("Downloading big.bin", async (report) => {
        report.report("1 MB / 10 MB", 10);
        report.report("10 MB / 10 MB", 100);
        return "done";
    });
    assert.equal(result, "done", "the task result is returned");
    assert.equal(notifications.length, 1, "one notification");
    assert.equal(notifications[0].options.location, vscodeStub.ProgressLocation.Notification, "on the notification side");
    assert.equal(notifications[0].options.title, "Downloading big.bin", "with the operation name");
    assert.deepEqual(notifications[0].messages, ["1 MB / 10 MB", "10 MB / 10 MB"], "every message reaches the bar");
    assert.deepEqual(notifications[0].increments, [10, 100], "and the percentage");
    assert.match(text(), /Downloading big\.bin took \d+ms/, "the log has the duration");

    // --- a fast operation must not flash anything
    notifications.length = 0;
    await Progress.run("Quick query", async () => 42, { delayMs: 50 });
    assert.equal(notifications.length, 0, "a task that finishes before the delay shows no notification");

    // --- a slow one appears, with the message reported before it appeared
    notifications.length = 0;
    await Progress.run("Slow listing", async (report) => {
        report.report("listing 8124 entries");
        await new Promise((resolve) => setTimeout(resolve, 120));
        return "ok";
    }, { delayMs: 30 });
    assert.equal(notifications.length, 1, "a slow task shows up");
    assert.ok(notifications[0].messages.includes("listing 8124 entries"), "including what was reported before it appeared");

    // --- a transfer reads in bytes, speed and time left
    notifications.length = 0;
    await Progress.runTransfer("Downloading x", async (report) => {
        report(5 * 1024 * 1024, 10 * 1024 * 1024);
        return undefined;
    });
    const transferMessage = notifications[0].messages.pop();
    assert.match(transferMessage, /5\.0 MB \/ 10\.0 MB/, "bytes done and total");
    assert.match(transferMessage, /\/s/, "the speed");
    assert.match(transferMessage, /s left/, "and the estimate");
    assert.deepEqual(notifications[0].increments, [50], "with half done");

    // --- a failure is logged and still rethrown, so the caller decides
    notifications.length = 0;
    await assert.rejects(
        () => Progress.run("Broken", async () => { throw Object.assign(new Error("no route to host"), { code: "ECONNREFUSED" }); }),
        /no route to host/,
        "the error is not swallowed",
    );
    assert.match(text(), /Broken failed after \d+ms: ECONNREFUSED/, "and the log says which operation failed and why");

    // --- the log level is what switches detail on
    settings = { logLevel: "off" };
    channel.lines.length = 0;
    Console.debug("nothing should be written");
    Console.info("nor this");
    assert.equal(text(), "", "level off writes nothing");

    settings = { logLevel: "debug" };
    channel.lines.length = 0;
    Console.info("connected to alpha-smb");
    Console.debug("sftp list: /home");
    Console.detail("upload", { size: 1024, path: "/a/b" });
    assert.match(text(), /INFO connected to alpha-smb/, "info is written");
    assert.match(text(), /DEBUG sftp list: \/home/, "debug is written");
    assert.match(text(), /DEBUG upload: \{"size":1024,"path":"\/a\/b"\}/, "detail is written as data");
    assert.ok(!/password/i.test(text()), "and no secret is printed");

    // --- errors are never hidden by the level: the button has to lead somewhere
    settings = { logLevel: "off" };
    channel.lines.length = 0;
    dialogs.length = 0;
    Console.reportError(new Error("connect ECONNREFUSED 127.0.0.1:1"), "Cannot connect to alpha-smb");
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(dialogs.length, 1, "the user gets a notification");
    assert.match(dialogs[0].message, /Cannot connect to alpha-smb: connect ECONNREFUSED/, "with the reason in it");
    assert.ok(dialogs[0].actions.includes("Show Details"), "and a way to see the details");
    assert.match(text(), /ERROR/, "the channel has a safe diagnostic even at level off");

    // --- clicking Show Details opens the channel
    vscodeStub.window.showErrorMessage = () => Promise.resolve("Show Details");
    channel.shown = false;
    Console.reportError(new Error("second failure"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(channel.shown, true, "Show Details reveals the log");

    // --- the setting and the command are reachable
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const logLevel = manifest.contributes.configuration.properties["dbclient-config.logLevel"];
    assert.deepEqual(logLevel.enum, ["off", "error", "info", "debug"], "the level can be switched");
    assert.equal(logLevel.default, "off", "and is quiet by default");
    const logCommand = manifest.contributes.commands.find((command) => command.command === "dbclient.log.show");
    assert.ok(logCommand, "there is a Show Logs command in the palette");

    // --- the operations that take a while go through the bar
    const tree = fs.readFileSync(path.join(root, "src", "provider", "treeDataProvider.ts"), "utf8");
    assert.match(tree, /Progress\.run\(\s*vscode\.l10n\.t\("Connecting to \{0\}…"/, "connecting shows progress");
    assert.match(tree, /Console\.reportError\(error, vscode\.l10n\.t\("Cannot connect to \{0\}", name\)\)/, "and a failure says which connection");

    // --- every transport reports bytes, and every transport is traceable
    const ftp = fs.readFileSync(path.join(root, "src", "model", "fileTree", "ftpFileTreeClient.ts"), "utf8");
    assert.match(ftp, /async upload\(localPath: string, path: string, onProgress/, "an FTP upload reports bytes");
    const transport = fs.readFileSync(path.join(root, "src", "model", "fileTree", "transport.ts"), "utf8");
    assert.match(transport, /Console\.span\(`\$\{config\.name\} \$\{label\}`\)/, "every request is timed in the log, in one place");
    assert.match(transport, /Console\.detail\(`\$\{config\.name\} \$\{label\}`/, "and its arguments are logged in debug");
    const smb = fs.readFileSync(path.join(root, "src", "model", "fileTree", "smbFileTreeClient.ts"), "utf8");
    assert.match(smb, /async upload\(localPath: string, path: string, onProgress/, "an SMB upload reports bytes");
    assert.match(smb, /const transport = createTransport\(/, "and its calls are bounded and traced by the shared runner");
    const s3 = fs.readFileSync(path.join(root, "src", "service", "connect", "s3Connection.ts"), "utf8");
    assert.match(s3, /onProgress\?: \(done: number, total: number\)/, "an S3 download reports bytes");
    const base = fs.readFileSync(path.join(root, "src", "model", "fileTree", "fileTreeBaseNode.ts"), "utf8");
    assert.match(base, /Console\.reportError\(error, vscode\.l10n\.t\("Download failed"\)\)/, "a transfer failure goes through the reporter");
    assert.match(base, /Progress\.run\(\s*vscode\.l10n\.t\("Reading \{0\}…"/, "a slow listing shows a bar");

    assert.equal(formatBytes(0), "0 B", "zero bytes");
    assert.equal(formatBytes(1536), "1.5 KB", "kilobytes");
    assert.equal(formatBytes(300 * 1024 * 1024), "300 MB", "megabytes");

    console.log("progressAndLogs: long operations report on the right, failures are explainable");
    process.exit(0);
})().catch((error) => { console.error("FAIL", error && error.stack); process.exit(1); });
