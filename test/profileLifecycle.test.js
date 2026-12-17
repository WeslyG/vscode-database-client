const assert = require("node:assert/strict");
const { requireTs, vscodeStub } = require("./testSetup");
const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");
const { Global } = requireTs("src/common/global.ts");
const { CommandKey } = requireTs("src/model/interface/node.ts");
const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
const { SchemaNode } = requireTs("src/model/database/schemaNode.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { ConnectionManager: CM } = requireTs("src/service/connectionManager.ts");
const { AvailabilityRegistry } = requireTs("src/service/connect/availability.ts");
const { ViewManager } = requireTs("src/common/viewManager.ts");
const { IConnection } = requireTs("src/service/connect/connection.ts");
const { QueryUnit } = requireTs("src/service/queryUnit.ts");
const { ExportService } = requireTs("src/service/export/exportService.ts");
const { ConnectService } = requireTs("src/service/connect/connectService.ts");
const { QueryRunner } = requireTs("src/service/connect/queryRunner.ts");
const { SshSessions } = requireTs("src/service/ssh/sshSession.ts");
const { EventEmitter } = require("node:events");
const { queryFolderId } = requireTs("src/service/sessionKey.ts");
const { FileManager } = requireTs("src/common/filesManager.ts");
const { createSshFileTreeClient } = requireTs("src/model/fileTree/sshFileTreeClient.ts");

const { SecretStore } = requireTs("src/service/secretStore.ts");
const secrets = new Map();
SecretStore.init({
    async get(key) { return secrets.get(key); },
    async store(key, value) { secrets.set(key, value); },
    async delete(key) { secrets.delete(key); },
});
const state = new Map();
const memento = { get: (key, fallback) => state.get(key) ?? fallback, async update(key, value) { state.set(key, value); } };
Global.context = { globalState: memento, workspaceState: memento, extensionPath: __dirname };
FileManager.storagePath = "/jry.dbclient";
DatabaseCache.initCache();
const provider = new DbTreeDataProvider(Global.context, "dbclient.connections");
const sqlite = key => new ConnectionNode(key, { dbType: "SQLite", dbPath: ":memory:", disable: false });
const save = node => node.indent({ command: CommandKey.update, refresh: false });
const read = async key => (await provider.getConnectionNodes()).find(node => node.key === key);
const panels = [];
ViewManager.createWebviewPanel = async option => {
    const panel = { type: option.type, events: [],
        panel: { onDidDispose(fn) { this.dispose = fn; return { dispose() {} }; } },
        on(type, fn) { this[type] = fn; return this; },
        emit(type, data) { this.events.push({ type, data }); } };
    option.eventHandler(panel);
    panels.push(panel);
};

async function main() {
    const n = sqlite("del");
    const other = sqlite("del1");
    await provider.addConnection(n);
    await provider.addConnection(other);
    const id = n.getConnectId(), otherId = other.getConnectId();
    const session = await CM.getConnection(n);
    await QueryUnit.queryPromise(session, "select 1");
    const second = await CM.getConnection(n, { sessionId: "import_1" });
    await CM.getConnection(other);
    CM.changeActive(n);
    vscodeStub.window.activeTextEditor = { document: { fileName: "/jry.dbclient/query/" + queryFolderId(n) + "/read.sql" } };
    assert.equal(CM.tryGetConnection(), n);
    n.setChildCache([n]);
    other.setChildCache([other]);
    DatabaseCache.setSchemaListOfConnection(n, [n]);
    await n.indent({ command: CommandKey.delete, refresh: false });
    assert.equal(CM.peek(id), undefined);
    assert.equal(CM.activeNode, undefined);
    CM.changeActive(other);
    assert.equal(CM.tryGetConnection(), null, "never fall back to another profile from a stale query file");
    const pg = new ConnectionNode("pg", { dbType: "PostgreSQL", database: "shop", port: 5432 });
    const schema = new SchemaNode("reports/2026", pg);
    const folder = queryFolderId(schema);
    vscodeStub.window.activeTextEditor = { document: { fileName: "/jry.dbclient/query/" + folder + "/read.sql" } };
    assert.equal(CM.tryGetConnection(), schema, "a nested schema path must keep the original owner");
    CM.closeProfile(pg.key);
    assert.equal(CM.tryGetConnection(), null, "an unavailable nested target cannot use the active sibling");
    vscodeStub.window.activeTextEditor = { document: { fileName: "/jry.dbclient/query/unresolved/read.sql" } };
    assert.equal(CM.tryGetConnection(), null);
    vscodeStub.window.activeTextEditor = { document: { fileName: "/jry.dbclient/query-backup/" + folder + "/read.sql" } };
    assert.equal(CM.tryGetConnection(), other, "only managed query files have an implicit target");
    vscodeStub.window.activeTextEditor = undefined;
    assert.equal(CM.tryGetConnection(), other);
    assert.equal(session.isAlive(), false);
    assert.equal(second.isAlive(), false);
    assert.equal(n.getCache(), undefined);
    assert.equal(n.getChildCache(), undefined);
    assert.equal(DatabaseCache.getSchemaListOfConnection(n), undefined);
    assert.ok(CM.peek(otherId));
    assert.equal(other.getChildCache()[0], other);
    assert.equal((await other.execute("select 1 as ok"))[0].ok, 1);
    await assert.rejects(n.execute("select 1"));

    const profile = new ConnectionNode("pending", { dbType: "MySQL", host: "test", usingSSH: true,
        ssh: { host: "jump", port: 22 }, disable: false });
    await provider.addConnection(profile);
    const target = new SchemaNode("shop", profile);
    const started = Promise.withResolvers();
    let releases = 0, creates = 0, queries = 0;
    CM.tunnelService.acquire = async node => ({ node, release() { releases++; } });
    const lateSocket = {
        connect(done) {
            // Like Oracle, the driver keeps its dead flag after an early end().
            started.resolve(() => { this.handle = {}; done(); });
        },
        query(_sql, done) { queries++; done(null, []); },
        end() { this.closed = true; this.handle = null; },
        isAlive() { return !this.closed && !!this.handle; },
    };
    const create = CM.create;
    CM.create = async () => { creates++; return lateSocket; };
    const pending = CM.getConnection(target, { force: true });
    const rejected = assert.rejects(pending);
    const finish = await started.promise;
    await provider.disableConnection(profile);
    finish();
    await rejected;
    assert.equal(lateSocket.closed, true);
    assert.equal(lateSocket.handle, null, "a late physical handle must close even with a sticky dead flag");
    assert.equal(queries, 0, "no USE after closure");
    assert.equal(releases, 1);
    assert.equal(creates, 1);
    assert.equal(CM.peek(profile.getConnectId()), undefined);
    assert.equal(AvailabilityRegistry.get(target.getConnectId()).state, "idle");
    await assert.rejects(CM.getConnection(target, { force: true }));
    await assert.rejects(CM.getConnection(await read(profile.key)));
    CM.create = create;

    const old = await read("del1");
    const live = await old.getConnection();
    old.name = "renamed";
    old.tags = ["work"];
    await save(old);
    assert.equal(await old.getConnection(), live);
    await old.newQuery();
    const tab = panels.at(-1);
    await provider.disableConnection(old);
    const reopened = await read("del1");
    await provider.openConnection(reopened);
    await reopened.newQuery();
    const fresh = panels.at(-1);
    assert.notEqual(tab.type, fresh.type, "preserve the old SQL tab");
    const calls = [];
    QueryUnit.runQuery = (_sql, node) => calls.push(node);
    ExportService.prototype.export = async () => calls.push("export");
    old.execute = async () => { calls.push("page"); return []; };
    tab.execute({ sql: "insert into test values (1)" });
    await tab.next({ sql: "select 1", pageNum: 2, pageSize: 1 });
    tab.export({ option: {} });
    assert.deepEqual(calls, []);
    assert.equal(tab.events.at(-1).type, "ERROR");
    fresh.execute({ sql: "select 1" });
    assert.deepEqual(calls, [reopened]);
    assert.equal((await reopened.execute("select 1 as ok"))[0].ok, 1);

    const edit = await read("del1");
    edit.dbPath = "changed.db";
    await save(edit);
    assert.equal(CM.peek(otherId), undefined);
    fresh.execute({ sql: "insert into test values (2)" });
    assert.equal(calls.length, 1);
    await assert.rejects(reopened.getConnection());
    const auth = sqlite("auth");
    await provider.addConnection(auth);
    await auth.getConnection();
    auth.password = "changed";
    await auth.indent({ command: CommandKey.update, intent: "replace", refresh: false });
    assert.equal(CM.peek(auth.getConnectId()), undefined);

    await closeDuringCommit();
    await cancelForm();
    await closeSsh();
    await closeDuringRead();
    await closeForwards();
    console.log("profileLifecycle: SQLite deletion, delayed disable, isolated siblings, edits and stale query tabs");
}

async function closeDuringCommit() {
    const node = sqlite("commit");
    const sent = Promise.withResolvers();
    const reply = Promise.withResolvers();
    const calls = [];
    CM.create = async () => ({
        connect(done) { done(); }, isAlive() { return true; },
        withTransaction: IConnection.prototype.withTransaction,
        beginTransaction(done) { done(); },
        query(sql, done) { calls.push(sql); done(null, []); },
        commit() { sent.resolve(); return reply.promise; },
        rollback() { calls.push("ROLLBACK"); },
        end() { calls.push("end"); },
    });
    const session = await node.getConnection();
    const save = assert.rejects(QueryUnit.runBatch(session, ["write"]), /unknown.*verify/i);
    await sent.promise;
    const queued = assert.rejects(QueryRunner.run(session, "queued"));
    CM.closeProfile(node.key);
    await Promise.all([save, queued]);
    reply.resolve();
    assert.deepEqual(calls, ["write", "end"]);
    assert.equal(QueryRunner.active().length, 0);
}

async function cancelForm() {
    const started = Promise.withResolvers();
    const option = { dbType: "SQLite", dbPath: ":memory:" };
    let closed = false;
    CM.create = async () => ({
        connect(done) { started.resolve(done); },
        isAlive() { return !closed; },
        end() { closed = true; },
    });
    await new ConnectService().openConnect(provider);
    const form = panels.at(-1);
    const attempt = form.connecting({ connectionOption: option });
    const finish = await started.promise;
    assert.ok(option.key);
    assert.ok([...CM.pending.values()].some(entry => entry.sessionId.startsWith("form_" + option.key + "_")));
    form.panel.dispose();
    finish();
    await attempt;
    assert.equal(closed, true);
    assert.equal(CM.peek(option.getConnectId()), undefined);
    assert.equal(await read(option.key), undefined);
    assert.deepEqual(form.events, []);
}

async function closeSsh() {
    const config = { host: "loopback", username: "test", port: 22, key: "ssh" };
    const delayed = Promise.withResolvers();
    SshSessions.clientFactory = () => Object.assign(new EventEmitter(), {
        connect() { this.emit("ready"); },
        sftp(done) { delayed.resolve(done); },
        destroy() { this.destroyed = true; },
    });
    const attempt = assert.rejects(SshSessions.getSession(config));
    const finish = await delayed.promise;
    CM.closeProfile(config.key);
    finish(null, {});
    await attempt;
    assert.equal(SshSessions.isConnected(config), false);
}

async function closeDuringRead() {
    const config = { host: "loopback", username: "test", port: 22, key: "sftp" };
    const first = Promise.withResolvers();
    let logins = 0, reads = 0;
    SshSessions.clientFactory = () => Object.assign(new EventEmitter(), {
        connect() { logins++; this.emit("ready"); },
        sftp(done) {
            done(null, { readdir(_path, reply) {
                if (++reads === 1) first.resolve(reply);
                else reply(null, []);
            } });
        },
        end() { this.emit("close"); },
    });
    const tree = createSshFileTreeClient(config);
    const reading = tree.list("/");
    const finish = await first.promise;
    CM.closeProfile(config.key);
    const fresh = SshSessions.getSession(config);
    finish(new Error("channel closed"));
    await assert.rejects(reading);
    await assert.rejects(tree.list("/"));
    assert.equal((await fresh).isAlive, true, "an old operation cannot drop a new login");
    assert.equal(logins, 2);
    assert.equal(reads, 1, "never replay a retired request");
    CM.closeProfile(config.key);
}

async function closeForwards() {
    const { ForwardService } = requireTs("src/service/ssh/forward/forwardService.ts");
    const forwards = new ForwardService();
    const a = { key: "forward", host: "127.0.0.1", port: 22, username: "fixture" };
    const b = { ...a, key: "forward1" };
    const options = { localHost: "127.0.0.1", localPort: 0, remoteHost: "127.0.0.1" };
    const first = { ...options, remotePort: 3306 }, second = { ...options, remotePort: 3307 };
    try {
        await forwards.forward(a, first);
        await forwards.forward(b, second);
        CM.closeProfile(a.key);
        assert.equal(forwards.list(a).find(item => item.id === first.id).state, false);
        assert.equal(forwards.list(b).find(item => item.id === second.id).state, true);
    } finally {
        ForwardService.closeAll();
    }
}

const watchdog = setTimeout(() => { throw Error("profile lifecycle check did not finish"); }, 15000);
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => clearTimeout(watchdog));
