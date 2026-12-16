const assert = require("node:assert/strict");
const { requireTs, vscodeStub } = require("./testSetup");
requireTs("src/service/secretStore.ts");
const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
const { CatalogNode } = requireTs("src/model/database/catalogNode.ts");
const { SchemaNode } = requireTs("src/model/database/schemaNode.ts");
const { NodeUtil } = requireTs("src/model/nodeUtil.ts");
const { Global } = requireTs("src/common/global.ts");
const { ViewManager } = requireTs("src/common/viewManager.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const { QueryUnit } = requireTs("src/service/queryUnit.ts");
const { ExportService } = requireTs("src/service/export/exportService.ts");

async function main() {
    const memento = { get: (_, fallback) => fallback, async update() {} };
    Global.context = { globalState: memento, workspaceState: memento, extensionPath: __dirname };
    requireTs("src/service/common/databaseCache.ts").DatabaseCache.initCache();
    const panels = [];
    const actions = {};
    ViewManager.createWebviewPanel = async option => {
        panels.push(option.type);
        option.eventHandler({ on(type, fn) { actions[type] = fn; return this; }, emit() {} });
    };
    const root = new ConnectionNode("fixture", { dbType: "PostgreSQL", database: "postgres", port: 5432 });
    const child = new CatalogNode("template1", root);
    root.getChildren = async () => [new CatalogNode("postgres", root), child];
    vscodeStub.window.showQuickPick = async items => items.find(item => (item.label ?? item) === "template1");
    await root.newQuery();
    let executed, paged, exported;
    QueryUnit.runQuery = (_sql, node) => { executed = node; };
    child.execute = async function () { paged = this; return []; };
    ExportService.prototype.export = async options => { exported = options.dbOption; };
    actions.execute({ sql: "select 1" });
    assert.equal(executed.database, "template1");
    assert.equal(executed, child);
    await actions.next({ sql: "select 1", pageNum: 1, pageSize: 10 });
    actions.export({ option: {} });
    assert.equal(paged, child);
    assert.equal(exported, child);
    assert.deepEqual(panels, ["QueryWorkspace:" + child.getConnectId({ withSchema: true })]);
    const previousActive = ConnectionManager.activeNode;
    assert.equal(previousActive, child);
    vscodeStub.window.showQuickPick = async () => undefined;
    await root.newQuery();
    assert.equal(ConnectionManager.activeNode, previousActive);
    assert.equal(panels.length, 1);

    vscodeStub.window.showQuickPick = () => assert.fail("unexpected picker");
    const mysql = new ConnectionNode("mysql", { dbType: "MySQL" });
    const schema = new SchemaNode("shop", mysql);
    mysql.getChildren = async () => [schema];
    await mysql.newQuery();
    actions.execute({ sql: "select 1" });
    assert.equal(executed, schema);
    assert.equal(ConnectionManager.activeNode, schema);

    // An explicit Open Query on a child also chooses the target for a normal SQL file.
    const { queryCommands } = requireTs("src/commands/query.ts");
    const commands = queryCommands();
    const sibling = new SchemaNode("other", mysql);
    for (const selected of [sibling, child]) {
        await selected.newQuery();
        await commands["dbclient.runAllQuery"]();
        assert.equal(executed, selected, "editor must follow the explicit child selection");
    }
    // A late workspace result for an older query must not steal that selection.
    const { QueryWorkspacePage } = requireTs("src/service/result/queryWorkspace.ts");
    await QueryWorkspacePage.open(schema, "", { type: "DATA", content: { sql: "select 1" } });
    assert.equal(ConnectionManager.activeNode, child);

    const sqlite = new ConnectionNode("sqlite", { dbType: "SQLite", dbPath: ":memory:" });
    await sqlite.newQuery();
    actions.execute({ sql: "select 1" });
    assert.equal(executed, sqlite);
    assert.equal(ConnectionManager.activeNode, sqlite);
    const prepared = NodeUtil.of(executed);
    assert.equal(panels.at(-1), "QueryWorkspace:" + prepared.getConnectId({ withSchema: true }));
    console.log("querySelection: execute, page, export, cancellation, single schema, SQLite panel identity");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
