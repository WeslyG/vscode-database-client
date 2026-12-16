const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { requireTs } = require("./testSetup");
const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");
const { CommandKey } = requireTs("src/model/interface/node.ts");
const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { TableGroup } = requireTs("src/model/main/tableGroup.ts");
const { Global } = requireTs("src/common/global.ts");
const { Console } = requireTs("src/common/Console.ts");
const { FileManager } = requireTs("src/common/filesManager.ts");
const { ViewManager } = requireTs("src/common/viewManager.ts");
const { SecretStore } = requireTs("src/service/secretStore.ts");
const { ConnectService } = requireTs("src/service/connect/connectService.ts");
const key = "dbclient.connections";

async function fixture(t) {
    const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "profile-config-"));
    const file = path.join(dir, "config.json");
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const logs = [], reports = [], vault = new Map(), calls = [];
    const saved = {
        a: { dbType: "MySQL", name: "A", host: "server", port: "3306", ssh: { host: "jump", port: 22 } },
        b: { dbType: "SQLite", name: "B", dbPath: ":memory:" }
    };
    const state = {
        records: saved,
        get(name, fallback) { return name === key ? this.records : fallback; },
        async update(name, data) { if (name === key) this.records = structuredClone(data); }
    };
    Global.context = { globalState: state, workspaceState: state, extensionPath: __dirname };
    DatabaseCache.initCache();
    const provider = new DbTreeDataProvider(Global.context, key);
    const service = new ConnectService();
    const secrets = {
        async get(id) { calls.push("get"); return vault.get(id); },
        async store(id, value) { calls.push("store"); vault.set(id, value); },
        async delete(id) { calls.push("delete"); vault.delete(id); }
    };
    SecretStore.init(secrets);
    vault.set(SecretStore.id("a"), JSON.stringify({ password: "sentinel-db", sshPassword: "sentinel-ssh" }));
    FileManager.record = async (_, data) => { fs.writeFileSync(file, data); return file; };
    FileManager.show = async () => {};
    for (const method of ["reportError", "error", "info", "debug"]) Console[method] = (...args) => {
        logs.push(args.map(arg => arg instanceof Error ? arg.stack : String(arg)).join(" "));
        if (method === "reportError") reports.push(String(args[0]));
    };
    t.after(() => assert.doesNotMatch(logs.join(" "), /sentinel/));
    const open = async () => {
        await service.openConfig();
        return JSON.parse(fs.readFileSync(file, "utf8"));
    };
    const save = async value => {
        fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
        await ConnectService.saveConfig(file);
    };
    const read = async id => (await provider.getConnectionNodes()).find(n => n.key === id);
    const edit = async (id, { webview, retained } = {}) => {
        const replies = [], messages = [];
        const panel = {
            panel: webview,
            on(name, fn) { this[name] = fn; return this; },
            emit(name, data) {
                if (name === "edit") this.data = structuredClone(data);
                if (["success", "error"].includes(name)) { replies.push(name); messages.push(JSON.stringify(data)); }
            }
        };
        ViewManager.createWebviewPanel = opt => opt.eventHandler(panel);
        await service.openConnect(provider, retained ?? await read(id));
        await panel["route-connect"]();
        t.after(() => assert.doesNotMatch(messages.join(" "), /sentinel/));
        const submit = patch => panel.connecting({ connectionOption: structuredClone({ ...panel.data, ...patch }) });
        return { submit, replies, messages };
    };
    return { state, provider, service, secrets, vault, calls, logs, reports, read, open, save, edit };
}

test("config and form reject stale edits in both directions", async t => {
    const { service, state, open, save, edit, logs } = await fixture(t);
    service.connect = async () => {};
    const stale = await open();
    const form = await edit("b");
    await form.submit({ name: "form" });
    assert.deepEqual(form.replies, ["success"]);
    stale.a.name = "stale";
    await save(stale);
    assert.equal(state.records.b.name, "form");
    assert.equal(state.records.a.name, "A");
    assert.match(logs.at(-1), /reopen/i);
    const fresh = await open();
    fresh.b.name = "config";
    await save(fresh);
    await form.submit({ name: "stale" });
    assert.deepEqual(form.replies, ["success", "error"]);
    assert.equal(state.records.b.name, "config");
});

test("a rejected state write compensates rotation, clear, deletion and creation", async t => {
    const { service, state, edit, read, vault, provider } = await fixture(t);
    service.connect = async () => {};
    const original = structuredClone(state.records);
    const previous = structuredClone(vault);
    const form = await edit("a");
    const write = state.update;
    state.update = async () => { throw Error("sentinel-write"); };
    await form.submit({ password: "changed" });
    assert.deepEqual(form.replies, ["error"]);
    assert.deepEqual(vault, previous);
    await form.submit({ password: "", ssh: { password: "" } });
    assert.deepEqual(vault, previous);
    await assert.rejects((await read("a")).indent({ command: CommandKey.delete }));
    assert.deepEqual(vault, previous);
    const added = new ConnectionNode("c", { dbType: "MySQL", password: "new" });
    await assert.rejects(provider.addConnection(added));
    assert.deepEqual(vault, previous);
    assert.deepEqual(state.records, original);
    state.update = write;
    await form.submit({ password: "changed" });
    assert.deepEqual(form.replies, ["error", "error", "success"]);
    assert.equal((await SecretStore.load("a")).password, "changed");
});

test("queued additions and metadata updates do not replace siblings", async t => {
    const { provider, state, read } = await fixture(t);
    const node = await read("a");
    const group = Object.assign(Object.create(TableGroup.prototype), {
        key: "a", dbType: "MySQL", connectionKey: key, pinedTables: [],
        parent: { parent: node, label: "sales" }, reload: async () => {}
    });
    const first = new ConnectionNode("c", { dbType: "SQLite", name: "first" });
    const pending = Promise.all([
        provider.addConnection(first),
        provider.addConnection(new ConnectionNode("d", { dbType: "SQLite" })),
        DbTreeDataProvider.markUsed(node),
        group.pinTable("customers"),
        Object.assign(Object.create(TableGroup.prototype), group, { pinedTables: [] }).pinTable("orders"),
        provider.disableConnection(node)
    ]);
    first.name = "mutated";
    await pending;
    assert.deepEqual(Object.keys(state.records).sort(), ["a", "b", "c", "d"]);
    assert.equal(state.records.c.name, "first");
    assert.equal(state.records.a.disable, true);
    assert.ok(state.records.a.lastUsedAt);
    assert.deepEqual(state.records.a.pinedTablesMap, { "default-sales": ["customers", "orders"] });
});

test("public editor accepts a complete rename without reading locked credentials", async t => {
    const { calls, state, open, save, logs, vault, secrets } = await fixture(t);
    const previous = structuredClone(vault);
    secrets.get = async () => { calls.push("locked"); throw Error("sentinel-locked"); };
    const data = await open();
    data.a.name = "renamed";
    await save(data);
    assert.equal(state.records.a.name, "renamed");
    assert.deepEqual(Object.keys(state.records).sort(), ["a", "b"]);
    assert.deepEqual(calls, []);
    assert.deepEqual(vault, previous);
    const original = structuredClone(state.records);
    for (const invalid of ["", "{sentinel-", {}, [], { a: data.a }, { ...data, c: data.a },
        { ...data, a: { ...data.a, ssh: { host: "jump" } } },
        { ...data, b: { dbType: "SQLite" } }, { ...data, a: { ...data.a, password: "" } }]) {
        const before = logs.length;
        await save(invalid);
        assert.deepEqual(state.records, original);
        assert.ok(logs.length > before);
    }
});

test("an invalid or lossy snapshot never passes the public parser", () => {
    const { parseProfileConfig } = requireTs("src/service/connect/profileConfig.ts");
    const profile = { dbType: "MySQL", name: "A" };
    assert.deepEqual(parseProfileConfig(JSON.stringify({ a: profile })), { a: profile });
    for (const invalid of [
        { password: "" }, { esToken: null }, { connectionUrl: "" }, { secretAccessKey: "" },
        { sessionToken: "sentinel" }, { extra: "" }, { key: "other" }, { dbType: "unknown" },
        { ssh: { password: "" } }, { ssh: { port: [] } }, { ssh: { passphrase: "" } },
        { ssh: { privateKey: "" } }, { ssh: { algorithms: { cipher: [null] } } },
        { usingSSH: true }, { disable: "yes" }, { tags: [2] }, { port: 65536 }, { port: "no" },
        { pinedTablesMap: { wrong: 1 } }, { name: {} }, { host: "sentinel@host" }
    ]) assert.throws(() => parseProfileConfig(JSON.stringify({ a: { ...profile, ...invalid } })));
    for (const invalid of ["", "null", "[]", "{}", '{"a":{"dbType":"MySQL","dbType":"SSH"}}',
        '{"__proto__":{"dbType":"MySQL"}}', '{"a":[]}', '{"a":{"dbType":"MySQL"},"a":{"dbType":"MySQL"}}']) {
        assert.throws(() => parseProfileConfig(invalid));
    }
});

test("a late login cannot overwrite a new edit or answer a superseding attempt", async t => {
    const { state, service, open, save, edit } = await fixture(t);
    const form = await edit("b");
    const first = Promise.withResolvers();
    service.connect = async () => first.promise;
    const late = form.submit({ name: "late" });
    const data = await open();
    data.b.name = "newer";
    await save(data);
    first.resolve();
    await late;
    assert.deepEqual(form.replies, ["error"]);
    assert.equal(state.records.b.name, "newer");

    const second = Promise.withResolvers();
    service.connect = async node => node.name === "slow" ? second.promise : undefined;
    const fresh = await edit("b");
    const slow = fresh.submit({ name: "slow" });
    await fresh.submit({ name: "fast" });
    second.resolve();
    await slow;
    assert.deepEqual(fresh.replies, ["success"]);
    assert.equal(state.records.b.name, "fast");
});

test("invalidation during an optimistic disk write restores both stores", async t => {
    const { state, service, edit, vault } = await fixture(t);
    service.connect = async () => {};
    const original = structuredClone(state.records);
    const previous = structuredClone(vault);
    const form = await edit("a");
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    const update = state.update;
    state.update = async function (name, data) {
        await update.call(this, name, data);
        if (data.a?.name === "pending") {
            started.resolve();
            await release.promise;
        }
    };
    const pending = form.submit({ name: "pending", password: "rotated" });
    await started.promise;
    assert.deepEqual(form.replies, []);
    ConnectionManager.closeProfile("a");
    release.resolve();
    await pending;
    assert.deepEqual(form.replies, ["error"]);
    assert.match(form.messages[0], /reopen/i);
    assert.deepEqual(state.records, original);
    assert.deepEqual(vault, previous);
});

test("restoration failure reports recovery without leaking the store error", async t => {
    const { state, service, edit, secrets } = await fixture(t);
    service.connect = async () => {};
    const form = await edit("a");
    const write = secrets.store;
    secrets.store = async (id, value) => {
        if (JSON.parse(value).password === "sentinel-db") throw Error("sentinel-recovery");
        await write(id, value);
    };
    state.update = async () => { throw Error("sentinel-storage"); };
    await form.submit({ name: "edit", password: "changed" });
    assert.deepEqual(form.replies, ["error"]);
    assert.match(form.messages[0], /restore/i);
});

test("a validation session cannot update lastUsedAt before committing", async t => {
    const { state, edit } = await fixture(t);
    const form = await edit("b");
    const writes = [];
    const update = state.update;
    state.update = async function (name, data) {
        if (name === key) writes.push(data.b);
        await update.call(this, name, data);
    };
    await form.submit({ name: "confirmed" });
    assert.deepEqual(form.replies, ["success"]);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].lastUsedAt, undefined);
    assert.equal(writes[0].name, "confirmed");
});

test("projected older profiles cannot lose plaintext secrets on a config save", async t => {
    const { state, open, save, calls, logs } = await fixture(t);
    state.records.a.password = "sentinel-plain";
    const original = structuredClone(state.records);
    const config = await open();
    assert.doesNotMatch(JSON.stringify(config), /sentinel/);
    config.b.name = "other";
    await save(config);
    assert.deepEqual(state.records, original);
    assert.deepEqual(calls, []);
    assert.match(logs.at(-1), /Edit Connection/);
});

test("tag removal and usage update preserve both records with a locked keychain", async t => {
    const { state, read, calls, secrets } = await fixture(t);
    const { TagStore } = requireTs("src/service/tag/tagStore.ts");
    state.records.a.tags = ["remove", "keep"];
    state.records.b.tags = ["remove"];
    const get = state.get;
    state.get = function (name, fallback) {
        return name === "dbclient.tags" ? [{ id: "remove", name: "old" }] : get.call(this, name, fallback);
    };
    const node = await read("a");
    calls.length = 0;
    secrets.get = async () => { calls.push("locked"); throw Error("sentinel-locked"); };
    await Promise.all([TagStore.remove("remove"), DbTreeDataProvider.markUsed(node)]);
    assert.deepEqual(state.records.a.tags, ["keep"]);
    assert.deepEqual(state.records.b.tags, []);
    assert.ok(state.records.a.lastUsedAt);
    assert.deepEqual(calls, []);
});

for (const action of ["dispose", "reuse"]) {
    test(`failed rollback still warns after panel ${action} during persistence`, async t => {
        const { state, service, edit, reports, secrets } = await fixture(t);
        service.connect = async () => {};
        const webview = {
            onDidDispose(callback) { this.dispose = callback; return { dispose() {} }; }
        };
        const form = await edit("a", { webview });
        const started = Promise.withResolvers(), release = Promise.withResolvers();
        const update = state.update;
        state.update = async function (name, data) {
            if (name === key && data.a.name === "pending") {
                await update.call(this, name, data);
                started.resolve();
                await release.promise;
            } else if (name === key && action === "reuse") {
                throw Error("sentinel-state-restore");
            } else {
                await update.call(this, name, data);
            }
        };
        const store = secrets.store;
        secrets.store = async (id, value) => {
            if (action === "dispose" && JSON.parse(value).password === "sentinel-db") throw Error("sentinel-restore");
            await store(id, value);
        };
        const pending = form.submit({ name: "pending", password: "sentinel-new" });
        await started.promise;
        let replacement;
        if (action === "dispose") webview.dispose();
        else replacement = await edit("b", { webview });
        release.resolve();
        await pending;
        assert.deepEqual(form.replies, []);
        if (replacement) assert.deepEqual(replacement.replies, []);
        assert.equal(reports.length, 1);
        assert.match(reports[0], /Failed to restore/);
    });
}

test("opening a retained node cannot adopt a newer config rename as its own revision", async t => {
    const { service, state, read, open, save, edit } = await fixture(t);
    service.connect = async () => {};
    state.records.a.disable = true;
    const retained = await read("a");
    const config = await open();
    config.a.name = "newer";
    await save(config);
    retained.disable = false;
    await retained.indent({ command: CommandKey.update, intent: "preserve", toggle: true });
    assert.equal(state.records.a.disable, false);
    assert.equal(state.records.a.name, "newer");
    const form = await edit("a", { retained });
    await form.submit({});
    assert.deepEqual(form.replies, ["error"]);
    assert.match(form.messages[0], /reopen/i);
    assert.equal(state.records.a.name, "newer");
    const fresh = await edit("a");
    await fresh.submit({ name: "fresh" });
    assert.deepEqual(fresh.replies, ["success"]);
    assert.equal(state.records.a.name, "fresh");
});
