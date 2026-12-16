// The connection UI has to be honest about three things at once: what it is doing right now
// (status bar), what is dead (red), and how much it is willing to hammer a server (limiter).
// The panel used to open a socket for every row it drew, which turned a profile full of dead
// connections into thousands of attempts per second.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const net = require("net");
const { requireTs, vscodeStub, root } = require("./testSetup");

/**
 * A minimal FTP server for the "a live connection comes back" assertion.
 *
 * The test used to dial a demo container on a fixed port, so the suite failed whenever that
 * container was not running - a red test that says nothing about the code. It answers exactly
 * the commands the login goes through: greeting, USER, PASS, FEAT, TYPE.
 */
function startFakeFtp() {
    return new Promise((resolve) => {
        const sockets = new Set();
        const server = net.createServer((socket) => {
            sockets.add(socket);
            socket.on("close", () => sockets.delete(socket));
            socket.on("error", () => sockets.delete(socket));
            socket.write("220 fake ftp ready\r\n");
            let buffer = "";
            socket.on("data", (chunk) => {
                buffer += chunk.toString();
                let index;
                while ((index = buffer.indexOf("\r\n")) >= 0) {
                    const line = buffer.slice(0, index);
                    buffer = buffer.slice(index + 2);
                    const command = line.split(" ")[0].toUpperCase();
                    if (command === "USER") socket.write("331 password required\r\n");
                    else if (command === "PASS") socket.write("230 logged in\r\n");
                    else if (command === "FEAT") socket.write("211 no features\r\n");
                    else if (command === "TYPE") socket.write("200 type set\r\n");
                    else if (command === "PWD") socket.write('257 "/" is current directory\r\n');
                    else if (command === "SYST") socket.write("215 UNIX\r\n");
                    else socket.write("200 ok\r\n");
                }
            });
        });
        server.listen(0, "127.0.0.1", () => resolve({
            port: server.address().port,
            close: () => { for (const socket of sockets) socket.destroy(); server.close(); },
        }));
    });
}

requireTs("src/provider/treeDataProvider.ts");
const { createTreeNode } = requireTs("src/provider/nodeFactory.ts");
const { Global } = requireTs("src/common/global.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { AvailabilityRegistry } = requireTs("src/service/connect/availability.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");

const items = [];
vscodeStub.window.createStatusBarItem = (alignment, priority) => {
    const item = { alignment, priority, text: "", tooltip: "", command: "", backgroundColor: undefined, shown: false,
        show() { this.shown = true; }, hide() { this.shown = false; } };
    items.push(item);
    return item;
};
vscodeStub.window.withProgress = (_options, task) => task();
vscodeStub.window.showErrorMessage = () => undefined;

const store = new Map();
const memento = { get: (key, fallback) => (store.has(key) ? store.get(key) : fallback), update: async (key, value) => { store.set(key, value); }, keys: () => [...store.keys()] };
Global.context = { globalState: memento, workspaceState: memento, extensionUri: { fsPath: "/tmp" }, subscriptions: [], globalStorageUri: { fsPath: "/tmp/x" }, secrets: { get: async () => undefined, store: async () => undefined, delete: async () => undefined } };
DatabaseCache.initCache();
const provider = new DbTreeDataProvider(Global.context, "dbclient.connections");
const bar = () => items[items.length - 1] || { text: "", shown: false, backgroundColor: undefined };

(async () => {
    // a row is a picture of what is saved: it must not open a socket
    const dead = createTreeNode("dead", { key: "dead", name: "dead-mysql", dbType: "MySQL", host: "127.0.0.1", port: 1, user: "u", password: "p" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(AvailabilityRegistry.get(dead.getConnectId()).state, "idle", "drawing a row must not connect");

    // while it runs, the status bar says so, on the right
    const attempt = ConnectionManager.getConnection(dead, { force: true }).catch((error) => error);
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.match(bar().text, /connecting/, "the status bar shows a connect in progress");
    assert.ok(bar().shown, "and is visible while it runs");
    const error = await attempt;
    assert.match(bar().text, /offline/, "a failed connect leaves the reason in the status bar");
    assert.ok(bar().backgroundColor, "with a red background");
    assert.match(String(error.message), /ECONNREFUSED/, "the failure itself is reported");

    // a connection that answers clears the red and the status bar says it is up
    const ftp = await startFakeFtp();
    const live = createTreeNode("live", { key: "live", name: "fake-ftp", dbType: "FTP", host: "127.0.0.1", port: ftp.port, user: "airdb", password: "airdb", disable: false });
    await ConnectionManager.getConnection(live, { force: true });
    assert.equal(AvailabilityRegistry.get(live.getConnectId()).state, "online", "a live connection comes back");

    // closing really closes
    await provider.disableConnection(live);
    ftp.close();
    assert.equal(ConnectionManager.peek(live.getConnectId()), undefined, "a closed connection holds no socket");
    assert.equal(live.disable, true, "and the row says closed");

    // Catalog and schema rows also contribute to their saved profile's status.
    const { SchemaNode } = requireTs("src/model/database/schemaNode.ts");
    const profile = createTreeNode("profile", { key: "profile", dbType: "PostgreSQL", host: "test", port: 5432 });
    const children = ["public", "pg_catalog"].map(name => new SchemaNode(name, profile));
    for (const child of children) child.database = "app";
    ConnectionManager.create = async node => ({
        connect(done) { done(); }, query(_, done) { done(null, []); },
        isAlive() { return !this.closed; }, probe() { return node.schema === "pg_catalog"; },
        end() { this.closed = true; },
    });
    const sessions = await Promise.all(children.map(child => child.getConnection()));
    const row = profile.getConnectId();
    assert.notEqual(row, children[0].getConnectId());
    assert.equal(AvailabilityRegistry.get(row).state, "online");
    assert.equal(await ConnectionManager.probe(row), true, "a healthy sibling answers the row probe");
    const delayed = Promise.withResolvers();
    sessions[0].probe = () => delayed.promise;
    ConnectionManager.changeActive(children[0]);
    const reply = ConnectionManager.probe(row, { maxAgeMs: 0 });
    await provider.disableConnection(profile);
    delayed.resolve(true);
    assert.equal(await reply, undefined, "a probe completed after close cannot change the row");
    assert.equal(ConnectionManager.activeNode, undefined);
    assert.ok(sessions.every(session => session.closed));
    assert.equal(AvailabilityRegistry.get(row).state, "idle");
    assert.equal(AvailabilityRegistry.get(children[0].getConnectId()).state, "idle");

    // the source: the status bar is right-aligned and every attempt updates it
    const global = fs.readFileSync(path.join(root, "src", "common", "global.ts"), "utf8");
    assert.match(global, /StatusBarAlignment\.Right/, "the activity item sits on the right");
    assert.match(global, /connecting…/, "and spells out that a connect is running");
    const manager = fs.readFileSync(path.join(root, "src", "service", "connectionManager.ts"), "utf8");
    assert.match(manager, /public static close\(key: string\)/, "closing is a real operation");
    assert.match(manager, /Global\.updateStatusBarItems\(connectionNode\)/, "attempts report themselves");
    const node = fs.readFileSync(path.join(root, "src", "model", "database", "connectionNode.ts"), "utf8");
    assert.ok(!/this\.getChildren\(\)\s*$/m.test(node), "a row constructor must not start a connection");

    console.log("connectionActivity: rows do not connect, the status bar reports attempts, closing closes");
    process.exit(0);
})().catch((error) => { console.error("FAIL", error && error.stack); process.exit(1); });
