// Drives the connection list provider through its message protocol, with a fake webview.
// This is what the panel does on screen: ready, expand, filter, sort, menu, run.
const assert = require("assert");
const path = require("path");
const { requireTs } = require("./testSetup");

const { Global } = requireTs("src/common/global.ts");
const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");
const { TagStore } = requireTs("src/service/tag/tagStore.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { ConnectionListView, branchesToRefresh } = requireTs("src/provider/connectionListView.ts");
const vscode = require("vscode");

function fakeContext() {
    const global = new Map();
    return {
        globalState: {
            get: (key, fallback) => (global.has(key) ? JSON.parse(JSON.stringify(global.get(key))) : fallback),
            update: async (key, value) => {
                global.set(key, JSON.parse(JSON.stringify(value)));
            },
        },
        workspaceState: { get: (_k, d) => d, update: async () => {} },
        extensionUri: { fsPath: path.resolve(__dirname, ".."), path: path.resolve(__dirname, ".."), scheme: "file" },
        global,
        subscriptions: [],
    };
}

/** A WebviewView good enough for the provider: it records what was posted. */
function fakeView() {
    const posted = [];
    let handler = null;
    return {
        posted,
        get handler() {
            return handler;
        },
        webview: {
            options: {},
            html: "",
            cspSource: "vscode-resource:",
            asWebviewUri: (uri) => uri,
            postMessage: (message) => {
                posted.push(message);
                return Promise.resolve(true);
            },
            onDidReceiveMessage: (callback) => {
                handler = callback;
                return { dispose() {} };
            },
        },
        onDidDispose() {
            return { dispose() {} };
        },
    };
}

const send = (view, message) => view.handler(message);
const last = (view, type) => [...view.posted].reverse().find((message) => message.type === type);

async function run() {
    const context = fakeContext();
    Global.context = context;
    DatabaseCache.initCache();

    const prod = await TagStore.create("prod", "charts.red");
    await TagStore.create("staging", "charts.blue");

    await context.globalState.update("dbclient.connections", {
        // disable: false means the connection is open, so it can be expanded
        a: { name: "shop-mongo", host: "10.0.0.5", port: "27017", dbType: "MongoDB", tags: [prod.id], disable: false },
        b: { name: "shop-mysql", host: "127.0.0.1", port: "3306", dbType: "MySQL", disable: false },
        c: { name: "analytics", host: "db.internal", port: "5432", dbType: "PostgreSQL", disable: false },
        // never opened: not expandable, so a click has to open it
        d: { name: "warehouse", host: "db.internal", port: "3307", dbType: "MySQL" },
        // a host that carries its own port and has none of its own: Elasticsearch and S3 are
        // saved like this, and the row used to read "127.0.0.1:9200:null"
        e: { name: "search", host: "127.0.0.1:9200", port: null, dbType: "ElasticSearch", disable: false },
    });

    // the provider reads the tree through DbTreeDataProvider.instances
    new DbTreeDataProvider(context, "dbclient.connections");

    const view = fakeView();
    const provider = new ConnectionListView(context.extensionUri, context);
    provider.resolveWebviewView(view);

    // --- the html carries a csp and loads the single list bundle
    assert.match(view.webview.html, /Content-Security-Policy/);
    assert.match(view.webview.html.replaceAll('\\','/'), /out\/webview\/js\/list\.js/);
    assert.match(view.webview.html, /nonce-/);

    // --- ready: state and the root rows
    await send(view, { type: "ready" });
    const state = last(view, "state");
    assert.ok(state, "ready answers with state");
    assert.strictEqual(state.sort, "name");
    assert.strictEqual(state.filter, "");
    assert.ok(state.labels.filter, "the search placeholder comes from the extension");
    assert.ok(Array.isArray(state.tags) && state.tags.length === 2, "tags are sent once for the whole list");

    const rows = last(view, "rows").rows;
    assert.strictEqual(rows.length, 5);
    assert.deepStrictEqual(rows.map((row) => row.label), ["analytics", "search", "shop-mongo", "shop-mysql", "warehouse"], "sorted by name");
    const search = rows.find((row) => row.label === "search");
    assert.strictEqual(search.description, "127.0.0.1:9200", "a host that has its own port is not given a second one");
    const closed = rows.find((row) => row.label === "warehouse");
    assert.strictEqual(closed.clickCommand, "dbclient.connection.open", "a closed connection opens on click");
    assert.strictEqual(closed.collapsible, false);
    // tags are a property of the connection, not of everything under it
    assert.deepStrictEqual(rows.filter((row) => row.tags).map((row) => row.label), ["shop-mongo"]);
    const mongo = rows.find((row) => row.label === "shop-mongo");
    assert.strictEqual(mongo.collapsible, true, "a connection expands");
    assert.strictEqual(mongo.expanded, false);
    assert.deepStrictEqual(mongo.tags, [{ name: "prod", color: "charts.red" }], "tags travel as data");
    assert.ok(mongo.iconSrc && mongo.iconSrc.endsWith(".svg"), "a database keeps its own svg icon");
    assert.strictEqual(mongo.description, "10.0.0.5:27017", "a row shows the endpoint the tree hid");

    // --- filter
    await send(view, { type: "filter", text: "shop" });
    assert.strictEqual(last(view, "rows").rows.length, 2, "typing filters the list");
    await send(view, { type: "filter", text: "" });
    await send(view, { type: "filter", text: "nothing-like-this" });
    const empty = last(view, "rows").rows;
    assert.strictEqual(empty.length, 1, "an empty result is one info row");
    assert.match(empty[0].label, /Nothing matches/, "and it says why");
    await send(view, { type: "filter", text: "" });
    assert.strictEqual(last(view, "rows").rows.length, 5);

    // --- sort
    await send(view, { type: "sort", mode: "type" });
    const byType = last(view, "rows").rows.map((row) => row.label);
    assert.notDeepStrictEqual(byType, ["analytics", "shop-mongo", "shop-mysql", "warehouse"], "type order differs from name order");
    await send(view, { type: "sort", mode: "name" });

    // --- expand: an unknown uid posts nothing, a known one asks the node
    const before = view.posted.length;
    await send(view, { type: "expand", uid: "no-such-node" });
    assert.strictEqual(view.posted.length, before, "an unknown node is ignored instead of crashing");

    // --- a refresh caused by one node only re-pushes that node's branch
    // rebuilding every branch made the whole tree blink whenever something under a single
    // table changed, so only the changed branch is fetched again
    const connection = "key@@host@9042#docker-cassandra";
    const keyspace = `${connection}/demo`;
    const table = `${keyspace}/Table`;
    const column = `${table}/customers`;
    const other = "key@@host@9200#docker-elasticsearch";
    const openBranches = [connection, keyspace, table, column, other];

    assert.deepStrictEqual(branchesToRefresh(openBranches, table), [table, column], "the changed node and what is under it");
    assert.deepStrictEqual(branchesToRefresh(openBranches, column), [column], "a leaf refreshes alone");
    assert.deepStrictEqual(branchesToRefresh(openBranches), openBranches, "a refresh with no node covers every open branch");
    assert.deepStrictEqual(branchesToRefresh(openBranches, "elsewhere"), [], "a branch that is not open is not pushed");
    // a uid that merely shares a prefix is a different branch
    assert.deepStrictEqual(branchesToRefresh([`${table}x/columns`], table), [], "prefix matching stops at a separator");

    // --- the context menu comes from the menu file, with readable titles
    await send(view, { type: "menu", uid: mongo.uid, x: 10, y: 20 });
    const menu = last(view, "menu");
    assert.strictEqual(menu.uid, mongo.uid);
    assert.strictEqual(menu.x, 10);
    const commands = menu.items.map((item) => item.command);
    for (const command of ["dbclient.connection.open", "dbclient.connection.edit", "dbclient.connection.delete", "dbclient.refresh"]) {
        assert.ok(commands.includes(command), `a connection menu should offer ${command}`);
    }
    const open = menu.items.find((item) => item.command === "dbclient.connection.open");
    assert.strictEqual(open.title, "Open Connection", "the title comes from the nls bundle, not the command id");
    assert.ok(!commands.some((command) => command.startsWith("dbclient.s3.")), "s3 actions do not belong on a SQL connection");
    assert.ok(menu.items.every((item) => item.group !== undefined), "groups drive the separators");

    // --- run: the command gets the node itself
    const executed = [];
    const original = vscode.commands.executeCommand;
    vscode.commands.executeCommand = async (command, node) => {
        executed.push({ command, node });
    };
    await send(view, { type: "run", command: "dbclient.connection.edit", uid: mongo.uid });
    assert.strictEqual(executed.length, 1);
    assert.strictEqual(executed[0].command, "dbclient.connection.edit");
    assert.strictEqual(executed[0].node.name, "shop-mongo", "the existing command handlers take the node itself");
    vscode.commands.executeCommand = original;

    // --- expansion state is ours, not the tree's
    await send(view, { type: "collapse", uid: mongo.uid });
    assert.deepStrictEqual(context.globalState.get("dbclient.list.expanded", []), []);

    // --- a failing handler answers with an error instead of dying silently
    await send(view, { type: "run", command: "dbclient.refresh", uid: "no-such-node" });
    assert.ok(last(view, "error"), "an unknown node reports an error to the panel");

    console.log("connectionListProvider: ready/expand/filter/sort/menu/run all behave");
}

run().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
