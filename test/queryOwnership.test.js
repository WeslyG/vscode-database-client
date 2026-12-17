const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { requireTs, vscodeStub } = require("./testSetup");
requireTs("src/service/secretStore.ts");
const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
const { CatalogNode } = requireTs("src/model/database/catalogNode.ts");
const { SchemaNode } = requireTs("src/model/database/schemaNode.ts");
const { TableGroup } = requireTs("src/model/main/tableGroup.ts");
const { QueryGroup } = requireTs("src/model/query/queryGroup.ts");
const { QueryNode } = requireTs("src/model/query/queryNode.ts");
const { QueryUnit } = requireTs("src/service/queryUnit.ts");
const { ConnectionManager: CM } = requireTs("src/service/connectionManager.ts");
const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");
const { FileManager } = requireTs("src/common/filesManager.ts");
const { Global } = requireTs("src/common/global.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const state = new Map();
const memento = { get: (key, fallback) => state.get(key) ?? fallback, async update(key, value) { state.set(key, value); } };
Global.context = { extensionPath: __dirname, globalState: memento, workspaceState: memento };
DatabaseCache.initCache();

function targets() {
    const root = new ConnectionNode("local", { dbType: "PostgreSQL", host: "localhost", port: 5432, password: "keep-private" });
    const catalog = new CatalogNode("demo", root);
    return ["a:b", "ab", "AB", "name/part"].map(name => new SchemaNode(name, catalog));
}

test("The table cache and its parents cannot cross a schema or profile lifetime", async t => {
    const [a,b] = targets();
    assert.equal(a.uid, b.uid, "retain the public tree id");
    assert.equal(a.getCache()?.schema, "a:b");
    const tables = async owner => {
        const group = new TableGroup(owner);
        group.execute = async () => [{ name: "items" }];
        return (await group.getChildren()).find(item => item.table === "items");
    };
    const first = await tables(a);
    const second = await tables(b);
    assert.equal(first.parent.parent, a);
    assert.equal(second.parent.parent, b);
    assert.equal(a.getByRegion("items"), first);
    assert.equal(b.getByRegion("items"), second);
    CM.closeProfile(a.key);
    assert.equal(a.getByRegion("items"), undefined);
    const [fresh] = targets();
    const replacement = await tables(fresh);
    assert.notEqual(first, replacement);
    assert.equal(replacement.parent.parent, fresh);
    assert.equal(a.getByRegion("items"), undefined);
});

function storage(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbclient-query-"));
    FileManager.storagePath = dir;
    t.after(() => {
        CM.closeProfile("local");
        fs.rmSync(dir, { recursive: true, force: true });
        vscodeStub.window.activeTextEditor = undefined;
    });
    t.mock.method(DbTreeDataProvider, "refresh", () => {});
    vscodeStub.window.showInputBox = async () => "report";
    vscodeStub.workspace.openTextDocument = async fileName => ({ fileName });
    vscodeStub.window.showTextDocument = async document => { vscodeStub.window.activeTextEditor = { document }; };
    return path.join(dir, "query");
}

test("New files use stable disjoint names even on case-insensitive disks and cannot be truncated", async t => {
    const dir = storage(t);
    const nodes = targets();
    const paths = [];
    for (const target of nodes) {
        const group = new QueryGroup(target);
        await group.add();
        const [saved] = await group.getChildren();
        await saved.open();
        const file = vscodeStub.window.activeTextEditor.document.fileName;
        assert.match(path.relative(dir, path.dirname(file)), /^[a-f0-9]{64}$/);
        paths.push(file);
        fs.writeFileSync(file, target.schema);
        await assert.rejects(group.add(), { code: "EEXIST" });
        assert.equal(fs.readFileSync(file, "utf8"), target.schema);
        assert.equal(CM.tryGetConnection().schema, target.schema);
    }
    assert.equal(new Set(paths.map(file => file.toLowerCase())).size, 4);
    CM.closeProfile("local");
    const fresh = targets();
    assert.equal(CM.tryGetConnection(), null, "a retained document belongs to the old generation");
    for (const [index, fileName] of paths.entries()) {
        vscodeStub.window.activeTextEditor = { document: { fileName } };
        assert.equal(CM.tryGetConnection(), fresh[index]);
    }
    vscodeStub.window.showInputBox = async () => "../escape";
    await assert.rejects(new QueryGroup(fresh[0]).add());
    assert.equal(fs.existsSync(path.join(dir, "escape.sql")), false);
});

test("An old shared path requires an explicit owner, persists that choice and never falls back", async t => {
    const dir = storage(t);
    const [a,b] = targets();
    const legacy = path.join(dir, a.getConnectId({ withSchema: true }), "draft.sql");
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, "update items set v=2");
    const group = new QueryGroup(a);
    const [draft] = await group.getChildren();
    const [other] = await new QueryGroup(b).getChildren();
    assert.ok(draft instanceof QueryNode && other instanceof QueryNode);
    const run = t.mock.method(QueryUnit, "runQuery", () => {});
    CM.changeActive(b);
    vscodeStub.window.activeTextEditor = { document: { fileName: legacy } };
    assert.equal(CM.tryGetConnection()?.schema ?? null, null);
    vscodeStub.window.showQuickPick = async () => undefined;
    await draft.run();
    assert.equal(run.mock.callCount(), 0);
    assert.equal(CM.activeNode, b);
    vscodeStub.window.showQuickPick = async items => items.find(item => item.label.includes("a:b"));
    await draft.open();
    assert.equal(CM.tryGetConnection().schema, "a:b");
    await other.run();
    assert.equal(run.mock.callCount(), 0, "an old tree entry under the losing schema cannot run");
    assert.equal((await new QueryGroup(b).getChildren()).some(node => node instanceof QueryNode), false);
    await draft.run();
    assert.equal(run.mock.calls[0].arguments[1].schema, "a:b");
    CM.closeProfile("local");
    assert.equal(CM.tryGetConnection(), null);
    const [fresh] = targets();
    vscodeStub.window.activeTextEditor = { document: { fileName: legacy } };
    vscodeStub.window.showQuickPick = async () => assert.fail("already resolved");
    assert.equal(CM.tryGetConnection(), fresh);
    assert.equal(fs.readFileSync(legacy, "utf8"), "update items set v=2");
    assert.doesNotMatch(JSON.stringify([...state]), /keep-private/);
});

test("A direct Run All cannot silently adopt another editor's owner choice", async t => {
    const dir = storage(t);
    const [a, b] = targets();
    const fileName = path.join(dir, a.getConnectId({ withSchema: true }), "draft.sql");
    fs.mkdirSync(path.dirname(fileName), { recursive: true });
    fs.writeFileSync(fileName, "select 1");
    const original = { fileName, isDirty: true };
    vscodeStub.window.activeTextEditor = { document: original };
    CM.changeActive(b);
    assert.equal(CM.tryGetConnection()?.schema ?? null, null);
    const { queryCommands } = requireTs("src/commands/query.ts");
    const commands = queryCommands();
    const run = t.mock.method(QueryUnit, "runQuery", () => {});
    vscodeStub.window.showQuickPick = async () => undefined;
    await commands["dbclient.runAllQuery"]();
    assert.equal(run.mock.callCount(), 0);
    const [query] = await new QueryGroup(a).getChildren();
    vscodeStub.window.showQuickPick = async items => items.find(item => item.label.includes("a:b"));
    await query.run();
    assert.equal(run.mock.callCount(), 1);
    assert.equal(CM.tryGetConnection()?.schema ?? null, null, "the already open draft is still unbound");
    await commands["dbclient.runAllQuery"]();
    assert.equal(run.mock.callCount(), 2);
    assert.equal(run.mock.calls[1].arguments[1], a);
    assert.equal(CM.tryGetConnection(), a);
});

test("An explicit legacy choice survives restart even when only a sibling loads first", async t => {
    const dir = storage(t);
    const [a] = targets();
    const fileName = path.join(dir, a.getConnectId({ withSchema: true }), "restart.sql");
    fs.mkdirSync(path.dirname(fileName), { recursive: true });
    fs.writeFileSync(fileName, "select 1");
    vscodeStub.window.showQuickPick = async items => items.find(item => item.label.includes("a:b"));
    const [saved] = await new QueryGroup(a).getChildren();
    await saved.open();
    const { queryFolderId } = requireTs("src/service/sessionKey.ts");
    const stable = queryFolderId({ ...a, connectionUrl: "https://user:secret@gateway/path//user:secret@server/main" });
    assert.notEqual(stable, queryFolderId({ ...a, connectionUrl: "https://gateway/path//server/other" }));
    const script = `
        const { requireTs, vscodeStub } = require("./test/testSetup");
        requireTs("src/service/secretStore.ts");
        const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
        const { CatalogNode } = requireTs("src/model/database/catalogNode.ts");
        const { SchemaNode } = requireTs("src/model/database/schemaNode.ts");
        const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
        requireTs("src/common/global.ts").Global.context = { globalState: { get: (_, value) => value }, extensionPath: process.cwd() };
        requireTs("src/common/filesManager.ts").FileManager.storagePath = process.argv[1];
        requireTs("src/service/common/databaseCache.ts").DatabaseCache.initCache();
        const root = new ConnectionNode("local", { dbType: "PostgreSQL", host: "localhost", port: 5432, password: "changed" });
        const catalog = new CatalogNode("demo", root);
        new SchemaNode("ab", catalog);
        vscodeStub.window.activeTextEditor = { document: { fileName: process.argv[2] } };
        const assert = require("node:assert/strict");
        assert.equal(ConnectionManager.tryGetConnection(), null);
        const original = new SchemaNode("a:b", catalog);
        assert.equal(ConnectionManager.tryGetConnection(), original);
        const { queryFolderId } = requireTs("src/service/sessionKey.ts");
        assert.equal(queryFolderId({ ...original, connectionUrl: "https://gateway/path//server/main" }), process.argv[3]);
    `;
    require("node:child_process").execFileSync(process.execPath, ["-e", script, path.dirname(dir), fileName, stable],
        { cwd: path.join(__dirname, ".."), windowsHide: true });
});

test("A rename collision keeps both saved queries and the old owner is rejected after close", async t => {
    storage(t);
    const [a] = targets();
    const group = new QueryGroup(a);
    await group.add();
    const [first] = await group.getChildren();
    await first.open();
    const file = vscodeStub.window.activeTextEditor.document.fileName;
    fs.writeFileSync(file, "first");
    vscodeStub.window.showInputBox = async () => "second";
    await group.add();
    const second = path.join(path.dirname(file), "second.sql");
    fs.writeFileSync(second, "second");
    await assert.rejects(first.rename(), { code: "EEXIST" });
    assert.equal(fs.readFileSync(second, "utf8"), "second");
    assert.equal(fs.readFileSync(file, "utf8"), "first");
    vscodeStub.window.showInputBox = async () => "renamed";
    await first.rename();
    assert.equal(fs.readFileSync(path.join(path.dirname(file), "renamed.sql"), "utf8"), "first");
    const run = t.mock.method(QueryUnit, "runQuery", () => {});
    CM.closeProfile("local");
    targets();
    await first.run();
    assert.equal(run.mock.callCount(), 0);
});
