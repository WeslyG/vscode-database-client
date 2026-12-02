// Two SSH defects met in one place: the cached session was handed out after it had died, so a
// second click reused a dead link; and opening an SSH host went through ConnectionManager,
// which has no connector for SSH and threw "SSH is not a database connection" - the row turned
// red even though the login had just succeeded.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, vscodeStub, root } = require("./testSetup");

requireTs("src/provider/treeDataProvider.ts");
const { Global } = requireTs("src/common/global.ts");
const { AvailabilityRegistry } = requireTs("src/service/connect/availability.ts");
const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { ClientManager } = requireTs("src/service/ssh/clientManager.ts");
// no network in the suite: the login itself is covered by the source checks below
ClientManager.getSSH = async () => ({ client: {}, sftp: {} });

vscodeStub.window.withProgress = (_options, task) => task();
vscodeStub.window.showErrorMessage = (message) => { throw new Error(`unexpected error dialog: ${message}`); };
vscodeStub.window.createStatusBarItem = () => ({ text: "", tooltip: "", command: "", backgroundColor: undefined, show() {}, hide() {} });

const store = new Map();
const memento = { get: (key, fallback) => (store.has(key) ? store.get(key) : fallback), update: async (key, value) => { store.set(key, value); }, keys: () => [...store.keys()] };
Global.context = { globalState: memento, workspaceState: memento, extensionUri: { fsPath: "/tmp" }, subscriptions: [], globalStorageUri: { fsPath: "/tmp/x" }, secrets: { get: async () => undefined, store: async () => undefined, delete: async () => undefined } };
DatabaseCache.initCache();
const provider = new DbTreeDataProvider(Global.context, "dbclient.connections");

(async () => {
    // opening a share/SSH host must build the file client, not ask ConnectionManager
    for (const contextValue of ["sshConnection", "ftpConnection", "smbConnection"]) {
        let listed = 0;
        const node = {
            contextValue, dbType: contextValue === "sshConnection" ? "SSH" : contextValue === "ftpConnection" ? "FTP" : "SMB",
            label: "host", host: "127.0.0.1", disable: true, key: `key-${contextValue}`,
            ssh: { key: `key-${contextValue}`, host: "127.0.0.1", port: 22, username: "u", password: "p" },
            getConnectId: () => `key-${contextValue}`,
            getChildren: async () => { listed++; return []; },
            indent: () => undefined,
        };
        await provider.openConnection(node);
        assert.equal(listed, 1, `${contextValue}: opening lists the tree once`);
        assert.equal(node.disable, false, `${contextValue}: the row is open after it worked`);
        assert.equal(AvailabilityRegistry.get(`key-${contextValue}`).state, "online", `${contextValue}: and is online`);
    }

    // a share that cannot be listed goes red and says why, instead of throwing
    const broken = {
        contextValue: "ftpConnection", dbType: "FTP", label: "broken", host: "127.0.0.1", disable: false,
        getConnectId: () => "key-broken",
        getChildren: async () => { throw new Error("no answer from the server"); },
        indent: () => undefined,
    };
    vscodeStub.window.showErrorMessage = () => undefined;
    await provider.openConnection(broken);
    const snapshot = AvailabilityRegistry.get("key-broken");
    assert.equal(snapshot.state, "offline", "a share that fails is marked offline");
    assert.match(String(snapshot.lastError), /no answer/, "with the reason");

    // the cached SSH session is checked before it is handed out
    const manager = fs.readFileSync(path.join(root, "src", "service", "ssh", "clientManager.ts"), "utf8");
    assert.match(manager, /alive = true/, "a cached session carries a liveness flag");
    assert.match(manager, /private static isUsable/, "and is checked before reuse");
    assert.match(manager, /public static invalidate/, "and can be dropped on demand");
    assert.match(manager, /client\.on\("close", forget\)/, "a closed session is forgotten");
    assert.match(manager, /if \(this\.isUsable\(cached\)\)/, "getSSH only returns a live one");

    // every SFTP call retries once on a lost session
    const sftpClient = fs.readFileSync(path.join(root, "src", "model", "fileTree", "sshFileTreeClient.ts"), "utf8");
    assert.match(sftpClient, /async function attempt<T>/, "there is a retry helper");
    assert.match(sftpClient, /ClientManager\.invalidate\(sshConfig\)/, "it drops the dead session");
    assert.match(sftpClient, /return attempt\("list"/, "listing goes through it");
    assert.match(sftpClient, /return attempt\("upload"/, "uploading goes through it");

    console.log("sshReconnect: a dead session is not reused and opening an SSH host no longer throws");
    process.exit(0);
})().catch((error) => { console.error("FAIL", error && error.stack); process.exit(1); });
