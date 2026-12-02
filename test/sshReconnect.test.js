// The SSH layer had three ways in, a cache that trusted itself, and no timeouts. These tests
// drive the session manager with a fake ssh2 client: one login per host, no hangs, no leaks,
// and the panel paths that open and close a connection.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");
const { requireTs, vscodeStub, root } = require("./testSetup");

requireTs("src/provider/treeDataProvider.ts");
const { Global } = requireTs("src/common/global.ts");
const { AvailabilityRegistry } = requireTs("src/service/connect/availability.ts");
const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { SshSessionManager, SshSessions } = requireTs("src/service/ssh/sshSession.ts");

vscodeStub.window.withProgress = (_options, task) => task();
vscodeStub.window.showErrorMessage = (message) => { throw new Error(`unexpected error dialog: ${message}`); };
vscodeStub.window.createStatusBarItem = () => ({ text: "", tooltip: "", command: "", backgroundColor: undefined, show() {}, hide() {} });

const store = new Map();
const memento = { get: (key, fallback) => (store.has(key) ? store.get(key) : fallback), update: async (key, value) => { store.set(key, value); }, keys: () => [...store.keys()] };
Global.context = { globalState: memento, workspaceState: memento, extensionUri: { fsPath: "/tmp" }, subscriptions: [], globalStorageUri: { fsPath: "/tmp/x" }, secrets: { get: async () => undefined, store: async () => undefined, delete: async () => undefined } };
DatabaseCache.initCache();
const provider = new DbTreeDataProvider(Global.context, "dbclient.connections");

/** A stand-in for an ssh2 Client: the manager only needs events, connect, sftp, end, destroy. */
class FakeClient extends EventEmitter {
    constructor(behaviour) {
        super();
        this.behaviour = behaviour;
        this.connections = 0;
        this.config = null;
        this.ended = false;
        this._sock = { destroyed: false, writable: true };
    }
    connect(config) {
        this.connections++;
        this.config = config;
        const later = (fn) => setTimeout(fn, 5);
        if (this.behaviour === "ready" || this.behaviour === "sftp-hang") { later(() => this.emit("ready")); }
        if (this.behaviour === "error") { later(() => this.emit("error", new Error("authentication failed"))); }
        if (this.behaviour === "close-before-ready") { later(() => this.emit("close")); }
        if (this.behaviour === "keyboard") {
            later(() => {
                this.emit("keyboard-interactive", "", "", "", [{ prompt: "Password: " }], (answers) => {
                    this.answers = answers;
                    this.emit("ready");
                });
            });
        }
    }
    sftp(callback) {
        if (this.behaviour === "sftp-hang") { return; }
        setTimeout(() => callback(null, { end() {} }), 5);
    }
    end() { this.ended = true; this.emit("close"); }
    destroy() { this.destroyed = true; this._sock.destroyed = true; }
}

const config = { key: "h1", host: "127.0.0.1", port: 22, username: "airdb", password: "airdb" };
function managerWith(behaviour) {
    const manager = new SshSessionManager();
    const clients = [];
    manager.clientFactory = () => { const client = new FakeClient(behaviour); clients.push(client); return client; };
    manager.clients = clients;
    return manager;
}

// the panel paths below go through the shared manager; give it a fake client, not a socket
SshSessions.clientFactory = () => new FakeClient("ready");

(async () => {
    // one login per host, even when two callers ask at the same time
    {
        const manager = managerWith("ready");
        const [first, second] = await Promise.all([manager.getSession(config), manager.getSession(config)]);
        assert.strictEqual(first, second, "concurrent callers share one session");
        assert.equal(manager.clients.length, 1, "and one login");
        assert.equal((await manager.getSession(config)).sftp !== undefined, true, "the cached session is reused");
        assert.equal(manager.clients.length, 1, "without dialling again");
    }

    // a session whose socket died is not handed out
    {
        const manager = managerWith("ready");
        const session = await manager.getSession(config);
        session.client._sock.destroyed = true;
        const next = await manager.getSession(config);
        assert.notStrictEqual(next, session, "a dead session is replaced");
        assert.equal(manager.clients.length, 2, "with a fresh login");
    }

    // every failure settles, none hangs
    {
        const manager = managerWith("error");
        await assert.rejects(() => manager.getSession(config), /authentication failed/, "a failed login rejects");
    }
    {
        const manager = managerWith("close-before-ready");
        await assert.rejects(() => manager.getSession(config), /closed before it was ready/, "a server that hangs up rejects instead of hanging");
    }
    {
        const manager = managerWith("hang");
        await assert.rejects(
            () => manager.getSession(config, { connectTimeoutMs: 60 }),
            /handshake timed out/,
            "a silent server times out",
        );
    }
    {
        const manager = managerWith("sftp-hang");
        await assert.rejects(
            () => manager.getSession(config, { connectTimeoutMs: 200, sftpTimeoutMs: 60 }),
            /SFTP subsystem did not start/,
            "a handshake without an sftp answer times out",
        );
    }

    // keyboard-interactive is answered with the saved password
    {
        const manager = managerWith("keyboard");
        const session = await manager.getSession(config);
        assert.deepEqual(manager.clients[0].answers, ["airdb"], "the password answers the prompt");
        assert.ok(session.isAlive, "and the session is usable");
    }

    // closing is real
    {
        const manager = managerWith("ready");
        const session = await manager.getSession(config);
        manager.close(config);
        assert.equal(session.isAlive, false, "a closed session is dead");
        assert.equal(manager.isConnected(config), false, "and is not cached");
        assert.equal(manager.clients[0].ended, true, "the client was ended");
    }
    {
        const manager = managerWith("ready");
        await manager.getSession(config);
        manager.closeAll();
        assert.equal(manager.isConnected(config), false, "closeAll leaves nothing behind");
    }

    // the manager itself never shows a dialog: the row and the status bar carry the state
    const source = fs.readFileSync(path.join(root, "src", "service", "ssh", "sshSession.ts"), "utf8");
    assert.ok(!/showErrorMessage/.test(source), "the session layer does not talk to the user");
    assert.match(source, /keepaliveInterval/, "sessions are kept alive");
    assert.match(source, /SFTP subsystem did not start/, "an sftp request cannot hang forever");
    assert.match(source, /this\.opening\.get\(key\)/, "a login is single-flight");
    assert.match(source, /public closeAll\(\)/, "and everything can be closed at once");

    // opening a share/SSH host builds the file client, not a query connection
    const { createTreeNode } = requireTs("src/provider/nodeFactory.ts");
    const savedSsh = { key: "s1", name: "mike-ssh", dbType: "SSH", host: "127.0.0.1", port: 59222, user: "airdb", password: "airdb" };
    const sshNode = createTreeNode("s1", savedSsh);
    assert.ok(sshNode.ssh, "an SSH node carries its config even when the saved record has none");
    assert.equal(sshNode.ssh.username, "airdb", "with the user from the saved record");
    assert.equal(sshNode.ssh.port, 59222, "and the port");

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

    // the panel unfolds an opened connection and folds a closed one
    const list = fs.readFileSync(path.join(root, "src", "provider", "connectionListView.ts"), "utf8");
    assert.match(list, /private async syncOpenState\(uid: string, node: Node\)/, "the row follows the open state");
    assert.match(list, /const failed = AvailabilityRegistry\.get\(node\.getConnectId\(\)\)\.state === "offline"/, "a failed connection is not unfolded");
    assert.match(list, /await this\.pushChildren\(uid, true\)/, "and a successful one shows its contents");

    // closing a connection closes its forwards, and shutdown leaves nothing running
    const tree = fs.readFileSync(path.join(root, "src", "provider", "treeDataProvider.ts"), "utf8");
    assert.match(tree, /ForwardService\.closeFor\(connectionNode\.ssh\)/, "closing a connection closes its forwards");
    const extension = fs.readFileSync(path.join(root, "src", "extension.ts"), "utf8");
    assert.match(extension, /SshSessions\.closeAll\(\)/, "deactivate closes the sessions");
    assert.match(extension, /ForwardService\.closeAll\(\)/, "and the forwards");
    assert.ok(!fs.existsSync(path.join(root, "src", "service", "ssh", "clientManager.ts")), "the old manager is gone");

    SshSessions.closeAll();
    console.log("sshReconnect: one login per host, bounded waits, real closing, and no dead ends");
    process.exit(0);
})().catch((error) => { console.error("FAIL", error && error.stack); process.exit(1); });
