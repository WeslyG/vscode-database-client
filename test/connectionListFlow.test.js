// Level 1.5: the real provider and the real component together, with the rows a real
// SQLite database produces. Catches what the two halves agree on but a person would notice:
// duplicate ids, rows without an id, a click that reaches the wrong node.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createDom } = require("./ui/dom.js");
const { requireTs } = require("./testSetup");

const dom = createDom();
const { window, document } = dom;

const { Global } = requireTs("src/common/global.ts");
const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { ConnectionListView } = requireTs("src/provider/connectionListView.ts");
const { mount } = require("./ui/mount.js");
const vscode = require("vscode");

function fakeContext(extensionUri) {
    const store = new Map();
    return {
        globalState: {
            get: (key, fallback) => (store.has(key) ? JSON.parse(JSON.stringify(store.get(key))) : fallback),
            update: async (key, value) => store.set(key, JSON.parse(JSON.stringify(value))),
        },
        workspaceState: { get: (_k, d) => d, update: async () => {} },
        extensionUri,
        store,
        subscriptions: [],
    };
}

async function run() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "airdb-list-flow-"));
    try {
        const file = path.join(dir, "flow.db");
        const { DatabaseSync } = require("node:sqlite");
        const seed = new DatabaseSync(file);
        try {
            seed.exec("create table demo (id integer primary key, name text); create table orders (id integer primary key, total real);");
        } finally {
            seed.close();
        }
        await exerciseList(file);
    } finally {
        dom.restore();
        fs.rmSync(dir, { recursive: true, force: true });
    }
    console.log("connectionListFlow: real rows, unique ids, table click reaches the right node");
}

async function exerciseList(file) {
    const extensionUri = { fsPath: path.resolve(__dirname, ".."), path: path.resolve(__dirname, ".."), scheme: "file" };
    const context = fakeContext(extensionUri);
    Global.context = context;
    DatabaseCache.initCache();

    await context.globalState.update("dbclient.connections", {
        a: { name: "alpha-sqlite", dbType: "SQLite", dbPath: file, disable: false },
    });

    new DbTreeDataProvider(context, "dbclient.connections");
    const provider = new ConnectionListView(extensionUri, context);

    // the panel the extension would talk to
    const posted = [];
    let handler = null;
    const view = {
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
        onDidDispose: () => ({ dispose() {} }),
    };
    provider.resolveWebviewView(view);

    const container = document.createElement("div");
    document.body.appendChild(container);
    const ui = await mount("src/vue/list/App.vue", container);

    // wire the two halves: what the component posts goes to the provider, and the other
    // way round, exactly like the real panel
    const send = async (message) => {
        await handler(message);
        for (const reply of posted.splice(0)) {
            await ui.receive(reply);
        }
        await ui.tick();
    };

    const seen = [];
    const sendAndCollect = async (message) => {
        await handler(message);
        const replies = posted.splice(0);
        for (const reply of replies) {
            seen.push(reply);
            await ui.receive(reply);
        }
        await ui.tick();
        return replies;
    };
    const rowsFrom = (type) => {
        const found = [...seen].reverse().find((message) => message.type === type);
        return found ? found.rows : [];
    };

    let connectionKey;
    try {
        await sendAndCollect({ type: "ready" });

        const rows = () => [...container.querySelectorAll(".row")];
        const byLabel = (label) => rows().find((element) => element.querySelector(".row__label")?.textContent === label);
        const click = (element) => element.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));

        assert.ok(byLabel("alpha-sqlite"), "the connection is listed");

        // expand it: SQLite has no schema level, so the groups come straight away
        const connectionUid = rowsFrom("rows").find((row) => row.label === "alpha-sqlite").uid;
        connectionKey = provider["nodes"].get(connectionUid).getConnectId();
        click(byLabel("alpha-sqlite").querySelector(".row__twisty"));
        await sendAndCollect({ type: "expand", uid: connectionUid });
        assert.ok(byLabel("Table"), "the table group appears");

        const groupUid = rowsFrom("children").find((row) => row.label === "Table").uid;
        click(byLabel("Table").querySelector(".row__twisty"));
        await sendAndCollect({ type: "expand", uid: groupUid });
        assert.ok(byLabel("demo"), "the tables appear");
        assert.ok(byLabel("orders"));
        assert.ok(ConnectionManager.peek(connectionKey), "the expansion used a live SQLite session");

        // every row needs a unique id, otherwise the panel cannot tell them apart
        const ids = [...provider["nodes"].keys()];
        assert.strictEqual(new Set(ids).size, ids.length, "node ids are unique");
        assert.ok(ids.every((id) => id !== "undefined"), "no row is left without an id");

        // clicking a table must reach dbclient.table.find with that table's node
        const executed = [];
        const original = vscode.commands.executeCommand;
        vscode.commands.executeCommand = async (command, node) => {
            executed.push({ command, node });
        };
        click(byLabel("demo"));
        await ui.tick();
        const run = ui.last("run");
        assert.strictEqual(run.command, "dbclient.table.find", "a table click asks for its data");
        await send(run);
        assert.strictEqual(executed.length, 1, "the command actually ran");
        assert.strictEqual(executed[0].command, "dbclient.table.find");
        assert.strictEqual(executed[0].node.table, "demo", "and it got the right table");
        vscode.commands.executeCommand = original;

        // one selected row, always
        assert.strictEqual(container.querySelectorAll(".row--active").length, 1, "exactly one row is selected");

        // a row without an id must not become a trap: clicking it reports an error, it does not
        // silently act on another node
        const filterRow = rows().find((element) => /Filter/.test(element.textContent || ""));
        if (filterRow) {
            click(filterRow);
            await ui.tick();
            const message = ui.last("run");
            assert.ok(!message || message.uid, "a row without an id does not run a command on a guess");
        }
    } finally {
        if (connectionKey) {
            ConnectionManager.close(connectionKey);
        }
        ui.app.unmount();
    }
}

run().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
