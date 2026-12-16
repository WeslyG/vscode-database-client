// Run against the disposable pg17 suite fixture. Its normal catalog list excludes
// templates, so supply the selected child explicitly and read its server identity.
const assert = require("node:assert/strict");
const { requireTs, vscodeStub } = require("../testSetup");
const { pg17 } = require("./suites");
requireTs("src/service/secretStore.ts");
const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
const { CatalogNode } = requireTs("src/model/database/catalogNode.ts");
const { Global } = requireTs("src/common/global.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const { ViewManager } = requireTs("src/common/viewManager.ts");
const { QueryPage } = requireTs("src/service/result/query.ts");

async function main() {
    const memento = { get: (_, fallback) => fallback, async update() {} };
    Global.context = { globalState: memento, workspaceState: memento, extensionPath: __dirname };
    DatabaseCache.initCache();
    const root = new ConnectionNode("test-pg", { ...pg17.node, dbType: pg17.dbType, database: "postgres" });
    const selected = new CatalogNode("template1", root);
    root.getChildren = async () => [new CatalogNode("postgres", root), selected];
    const actions = {};
    let opens = 0;
    ViewManager.createWebviewPanel = async option => {
        opens++;
        option.eventHandler({ on(type, fn) { actions[type] = fn; return this; }, emit() {} });
    };
    let timer;
    try {
        vscodeStub.window.showQuickPick = async items => items.find(item => item.label === "template1");
        await root.newQuery();
        assert.equal(ConnectionManager.activeNode, selected);
        const rows = await new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(Error("No query response")), 10000);
            QueryPage.send = async message => {
                if (message.type === "DATA") resolve(message.res.data);
                else if (message.type !== "RUN") reject(Error("Unexpected result " + message.type));
            };
            actions.execute({ sql: "select current_database() as selected" });
        });
        assert.deepEqual(rows, [{ selected: "template1" }]);
        vscodeStub.window.showQuickPick = async () => undefined;
        await root.newQuery();
        assert.equal(opens, 1);
        assert.equal(ConnectionManager.activeNode, selected);
        console.log("pg17 New Query returned template1 and cancellation retained the active panel");
    } finally {
        clearTimeout(timer);
        ConnectionManager.removeConnection(selected.getConnectId());
        ConnectionManager.removeConnection(root.getConnectId());
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
