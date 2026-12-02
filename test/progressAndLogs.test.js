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

const saved = { globalState: { get: () => undefined, update: async () => undefined }, workspaceState: { get: () => undefined, update: async () => undefined } };
Global.context = { ...saved, extensionUri: { fsPath: root }, subscriptions: [], globalStorageUri: { fsPath: "/tmp/x" } };

const text = () => channel.lines.join("\n");

(async () => {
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
        () => Progress.run("Broken", async () => { throw new Error("no route to host"); }),
        /no route to host/,
        "the error is not swallowed",
    );
    assert.match(text(), /Broken failed after \d+ms: no route to host/, "and the log says which operation failed and why");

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
    assert.match(text(), /ERROR/, "the channel has the full failure even at level off");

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
