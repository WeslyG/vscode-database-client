// The connection list is a webview, and the extension half of it is a message bridge: rows
// out, expand/menu/filter in. Nothing else in the suite touches that bridge, and a row that
// comes out without `collapsible` looks like a working list with nothing to click - which is
// exactly how a share tree shipped broken. This drives the bridge the way the panel does.
const assert = require("assert");
const { requireTs, vscodeStub } = require("./testSetup");

// the node tree pulls the provider in through several modules; loading it first keeps the
// require cycle in the order the extension itself uses
requireTs("src/provider/treeDataProvider.ts");
const { ConnectionListView } = requireTs("src/provider/connectionListView.ts");
const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");
const { Global } = requireTs("src/common/global.ts");

const saved = {
    "1795900000001": {
        key: "1795900000001", name: "alpha-smb", dbType: "SMB", host: "127.0.0.1", port: 59445, lastUsedAt: 300,
        user: "airdb", password: "airdb", database: "share", domain: "WORKGROUP",
        showHidden: false, disable: false,
    },
    "1795900000002": {
        key: "1795900000002", name: "zeta-ftp", dbType: "FTP", host: "127.0.0.1", port: 59231, lastUsedAt: 200,
        user: "airdb", password: "airdb", encoding: "utf8", showHidden: false, disable: false,
    },
    "1795900000003": {
        key: "1795900000003", name: "mike-ssh", dbType: "SSH", host: "127.0.0.1", port: 59222, lastUsedAt: 100,
        user: "airdb", password: "airdb", showHidden: false, disable: false,
    },
};

const store = new Map([["dbclient.connections", saved]]);
const memento = {
    get: (key, fallback) => (store.has(key) ? store.get(key) : fallback),
    update: async (key, value) => { store.set(key, value); },
    keys: () => [...store.keys()],
};
const context = {
    globalState: memento,
    workspaceState: memento,
    extensionUri: { fsPath: "/tmp/extension" },
    subscriptions: [],
    secrets: { get: async () => undefined, store: async () => undefined, delete: async () => undefined },
};
Global.context = context;

const posted = [];
const handlers = [];
const webview = {
    options: {},
    html: "",
    asWebviewUri: (uri) => ({ toString: () => String(uri.fsPath) }),
    postMessage: async (message) => { posted.push(message); return true; },
    onDidReceiveMessage: (handler) => { handlers.push(handler); return { dispose() {} }; },
    cspSource: "test",
};
const view = { webview, visible: true, onDidResolve: () => ({ dispose() {} }), show: () => undefined };

const provider = new DbTreeDataProvider(context, "dbclient.connections");
const list = new ConnectionListView(context.extensionUri, context);
list.resolveWebviewView(view);
const send = handlers[0];
const last = (type) => posted.filter((message) => message.type === type).pop();

(async () => {
    await send({ type: "ready" });

    // --- the root: one row per saved connection, each one openable
    const rows = last("rows").rows;
    assert.strictEqual(rows.length, 3, "every saved file connection is a row");
    // by name, which is the default
    assert.deepStrictEqual(rows.map((row) => row.label), ["alpha-smb", "mike-ssh", "zeta-ftp"]);
    for (const row of rows) {
        assert.strictEqual(row.collapsible, true, `${row.label} must have a chevron, or it cannot be opened`);
        assert.match(row.contextValue, /Connection$/, "the menu finds the connection actions by context value");
    }

    // --- expanding a connection asks the transport for the root listing
    const smb = rows.find((row) => row.label === "alpha-smb");
    await send({ type: "expand", uid: smb.uid });
    const children = last("children");
    assert.strictEqual(children.uid, smb.uid, "the children answer carries the uid that asked");
    assert.ok(children.rows.length > 0, "a branch is never empty: it has files or says why not");
    for (const child of children.rows) {
        // with the stand up this is the seeded share; without it, one row that says so
        assert.ok(child.contextValue, `${child.label} carries a context value for the menu`);
        if (child.contextValue === "smbFolder") {
            assert.strictEqual(child.collapsible, true, "a folder can be opened");
        }
        if (child.contextValue === "smbFile") {
            assert.strictEqual(child.collapsible, false, "a file is a leaf");
        }
    }

    // --- a menu is built from the row's context value, without a round trip to the node
    await send({ type: "menu", uid: smb.uid, x: 10, y: 20 });
    const menu = last("menu");
    assert.strictEqual(menu.uid, smb.uid);
    assert.ok(menu.items.length > 0, "the connection menu is not empty");
    assert.ok(
        menu.items.some((item) => String(item.command || "").includes("delete")),
        "deleting a connection is on its menu",
    );

    // --- an unknown uid must not throw: the panel can ask about a row it lost
    await send({ type: "expand", uid: "no/such/row" });
    await send({ type: "collapse", uid: "no/such/row" });
    assert.strictEqual(posted.filter((message) => message.type === "error").length, 0, "nothing to expand is not an error");

    // --- the three sort modes order the same three connections differently
    await send({ type: "sort", mode: "type" });
    assert.deepStrictEqual(
        last("rows").rows.map((row) => row.label),
        ["zeta-ftp", "alpha-smb", "mike-ssh"],
        "by type: FTP, SMB, SSH - not the name order",
    );
    assert.strictEqual(store.get("dbclient.sort"), "type", "the choice is remembered");
    await send({ type: "sort", mode: "recent" });
    assert.deepStrictEqual(
        last("rows").rows.map((row) => row.label),
        ["alpha-smb", "zeta-ftp", "mike-ssh"],
        "by last use, newest first",
    );
    await send({ type: "sort", mode: "name" });
    assert.deepStrictEqual(last("rows").rows.map((row) => row.label), ["alpha-smb", "mike-ssh", "zeta-ftp"], "back to by name");

    // --- filter and sort go through the provider and come back as rows
    await send({ type: "filter", text: "alpha-smb" });
    const filtered = last("rows").rows;
    assert.deepStrictEqual(filtered.map((row) => row.label), ["alpha-smb"], "the filter narrows the list");
    await send({ type: "filter", text: "" });
    await send({ type: "sort", mode: "type" });
    assert.strictEqual(last("rows").rows.length, 3, "sorting keeps every row");

    console.log("connectionList: the webview bridge sends rows, children and menus");
    process.exit(0);
})().catch((error) => {
    console.error("connectionList FAILED:", error && error.stack);
    process.exit(1);
});
