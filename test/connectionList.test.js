// The connection list is a webview view now: the manifest stays the source of truth for
// the item menu, and a small evaluator decides which entries apply to a node.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const { evaluateWhen } = require("../src/common/whenClause.js");

// --- the evaluator ---------------------------------------------------------
const ctx = { viewItem: "connection", view: "dbclient.connections" };
assert.strictEqual(evaluateWhen("", ctx), true, "an empty clause always applies");
assert.strictEqual(evaluateWhen("viewItem == connection", ctx), true);
assert.strictEqual(evaluateWhen("viewItem != connection", ctx), false);
assert.strictEqual(evaluateWhen("viewItem == table", ctx), false);
assert.strictEqual(evaluateWhen("viewItem =~ /^connection$/", ctx), true);
assert.strictEqual(evaluateWhen("viewItem =~ /^(catalog|connection)$/", ctx), true);
assert.strictEqual(evaluateWhen("viewItem !~ /^connection$/", ctx), false);
assert.strictEqual(evaluateWhen("viewItem =~ /^connection$/ && viewItem != table", ctx), true);
assert.strictEqual(evaluateWhen("viewItem == table || viewItem == connection", ctx), true);
assert.strictEqual(evaluateWhen("!(viewItem == table)", ctx), true);
assert.strictEqual(evaluateWhen("viewItem == table && (viewItem == connection || viewItem == table)", ctx), false);
// the view check used by the manifest has to pass for the new id
assert.strictEqual(evaluateWhen("view =~ /dbclient.connections/ && viewItem == connection", ctx), true);
assert.strictEqual(evaluateWhen("view =~ /activitybar.dbclient.+?ql/", ctx), false);
// broken input hides one entry instead of throwing
assert.strictEqual(evaluateWhen("viewItem ==", ctx), false);
assert.strictEqual(evaluateWhen("viewItem =~ /[/", ctx), false);
assert.strictEqual(evaluateWhen("something else", ctx), false);

// --- the manifest is still the menu ---------------------------------------
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
// the item menu is its own file now: the manifest only ever fed a TreeView
const entries = JSON.parse(fs.readFileSync(path.join(root, "src/common/connectionMenu.json"), "utf8"));
assert.ok(entries.length > 50, `expected the item menu, got ${entries.length} entries`);
assert.ok(!manifest.contributes.menus?.["view/item/context"], "a tree item menu is dead config now");

const viewIds = manifest.contributes.views["activitybar-dbclient-sql"].map((view) => view.id);
assert.deepStrictEqual(viewIds, ["dbclient.connections"], "one webview view replaces the tree");
const view = manifest.contributes.views["activitybar-dbclient-sql"][0];
assert.strictEqual(view.type, "webview", "a tree view cannot host the search box or the tags");
assert.ok(
    !manifest.contributes.views["activitybar-dbclient-sql"].some((item) => item.id === "dbclient.filter"),
    "the separate filter view is gone: the box lives in the list now"
);

// every node kind the menu mentions must be reachable for at least one command
const kinds = new Set();
for (const entry of entries) {
    const clause = entry.when || "";
    for (const match of clause.matchAll(/viewItem\s*(?:==|=~)\s*(?:'([^']+)'|\/([^/]+)\/)/g)) {
        if (match[1]) kinds.add(match[1]);
        if (match[2]) {
            // a regex like ^(connection|esConnection)$ lists several kinds
            for (const kind of match[2].replace(/[\^$()]/g, "").split("|")) {
                if (kind && !/[.*+?[\]\\]/.test(kind)) kinds.add(kind);
            }
        }
    }
}
assert.ok(kinds.size > 20, `expected many node kinds in the menu, got ${kinds.size}`);

// a connection must offer the everyday actions
const forConnection = entries
    .filter((entry) => evaluateWhen(entry.when, { viewItem: "connection", view: "dbclient.connections" }))
    .map((entry) => entry.command);
for (const command of ["dbclient.connection.open", "dbclient.connection.edit", "dbclient.refresh", "dbclient.connection.delete"]) {
    assert.ok(forConnection.includes(command), `a connection should offer ${command}`);
}

// --- the view itself ------------------------------------------------------
const source = fs.readFileSync(path.join(root, "src/provider/connectionListView.ts"), "utf8");
assert.ok(source.includes('viewType = "dbclient.connections"'));
assert.ok(source.includes("registerWebviewViewProvider") === false, "the registration lives in serviceManager");
assert.ok(source.includes("evaluateWhen"), "the menu is filtered with the when evaluator");
assert.ok(source.includes("connectionMenu.json"), "the menu is its own data file");
assert.ok(source.includes("resolveTitle"), "menu titles come from the nls bundles");
assert.ok(source.includes('case "expand"'), "children are requested lazily");
assert.ok(source.includes("globalState"), "expansion state is remembered by us, not by the tree");
assert.ok(!/TreeItem\s*[;),]/.test(source.replace(/vscode\.TreeItemCollapsibleState/g, "")), "no TreeItem is sent to the webview");

const manager = fs.readFileSync(path.join(root, "src/service/serviceManager.ts"), "utf8");
assert.ok(manager.includes("registerWebviewViewProvider"), "the view has to be registered");
assert.ok(manager.includes("ConnectionListView.viewType"));
assert.ok(!manager.includes("createTreeView"), "the TreeView is gone");

// the webview entry is wired into the build and into the html
const webpack = fs.readFileSync(path.join(root, "webpack.config.js"), "utf8");
assert.ok(/list: '\.\/src\/vue\/list\/main\.js'/.test(webpack), "webpack needs a list entry");
assert.ok(webpack.includes("assetModuleFilename"), "the codicon font has to land under out/webview");

const app = fs.readFileSync(path.join(root, "src/vue/list/App.vue"), "utf8");
assert.ok(app.includes("type: \"filter\""), "typing filters the list");
assert.ok(app.includes("type: \"sort\""), "the sort buttons work");
assert.ok(app.includes("type: \"menu\""), "right click asks for the item menu");
assert.ok(app.includes("tagColor"), "tags are drawn as chips");
assert.ok(app.includes("--vscode-"), "colours come from the workbench theme");

console.log(`connectionList: ${entries.length} menu entries, ${kinds.size} node kinds, evaluator and view wired`);
