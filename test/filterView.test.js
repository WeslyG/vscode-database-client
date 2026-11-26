// The connection filter is a permanent box above the tree, not a dialog: a TreeView cannot
// host an input, so the box is a webview view placed first in the same container.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const setup = require("./testSetup.js");

const root = path.resolve(__dirname, "..");

const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const views = manifest.contributes.views["activitybar-dbclient-sql"];
assert.ok(views.length >= 2, "the container should hold the filter box and the tree");
assert.strictEqual(views[0].id, "dbclient.filter", "the filter box has to be the first view");
assert.strictEqual(views[0].type, "webview", "a tree view cannot host an input");
assert.strictEqual(views[0].visibility, "visible", "the box is always visible, not something to open");
assert.strictEqual(views[1].id, "activitybar.dbclient.sql", "the tree stays where it was");

// no dialog, no icon: the old search and clear commands are gone
const commands = manifest.contributes.commands.map((c) => c.command);
assert.ok(!commands.includes("dbclient.tree.search"), "the input box command should be gone");
assert.ok(!commands.includes("dbclient.tree.clearSearch"), "the clear icon should be gone");
const titleMenu = manifest.contributes.menus["view/title"].map((m) => m.command);
assert.ok(!titleMenu.includes("dbclient.tree.search"), "no search icon in the title bar");
assert.ok(!titleMenu.includes("dbclient.tree.clearSearch"), "no clear icon in the title bar");

// the view itself
const source = fs.readFileSync(path.join(root, "src/provider/filterView.ts"), "utf8");
assert.ok(source.includes('viewType = "dbclient.filter"'));
assert.ok(/<input[^>]+type="search"/.test(source), "the box is a real input");
assert.ok(source.includes("Content-Security-Policy"), "a webview with scripts needs a CSP");
assert.ok(/script-src 'nonce-/.test(source), "the CSP should allow only the nonce script");
assert.ok(source.includes('type: "filter"'), "the box should post the filter to the extension");
assert.ok(source.includes("DbTreeDataProvider.setFilter"), "typing should apply the filter");
// typing must not rebuild the tree on every keystroke
assert.ok(/setTimeout\(\(\) => send\(input\.value\), \d+\)/.test(source), "the input should be debounced");
// Escape clears
assert.ok(source.includes('event.key === "Escape"'), "Escape should clear the box");

// and the tree side exposes what the view calls
const tree = fs.readFileSync(path.join(root, "src/provider/treeDataProvider.ts"), "utf8");
assert.ok(/public static async setFilter/.test(tree), "the provider needs a static setFilter");
assert.ok(/public static onFilterChanged/.test(tree), "the box should be able to follow the filter");
assert.ok(tree.includes("Nothing matches"), "an empty result should say so");

// the provider is registered with the window
const manager = fs.readFileSync(path.join(root, "src/service/serviceManager.ts"), "utf8");
assert.ok(manager.includes("registerWebviewViewProvider"), "the filter view has to be registered");
assert.ok(manager.includes("FilterViewProvider.viewType"));

// behaviour of the static filter path, with two live providers
const { DbTreeDataProvider } = setup.requireTs("src/provider/treeDataProvider.ts");
require("../src/model/database/connectionNode.ts");
const { Global } = require("../src/common/global.ts");

const store = new Map();
Global.context = {
  globalState: { get: (k, d) => (store.has(k) ? store.get(k) : d), update: async (k, v) => { store.set(k, v); } },
  workspaceState: { get: (_k, d) => d, update: async () => {} },
  extensionPath: root,
  secrets: { get: async () => undefined, store: async () => {}, delete: async () => {}, keys: async () => [] },
};
const { DatabaseCache } = require("../src/service/common/databaseCache.ts");
DatabaseCache.initCache();

store.set("dbclient.connections", {
  a: { name: "prod-mongo", dbType: "MongoDB", host: "10.0.0.1", tags: [] },
  b: { name: "shop-postgres", dbType: "PostgreSQL", host: "10.0.0.2", tags: [] },
});

(async () => {
  const provider = new DbTreeDataProvider(Global.context, "dbclient.connections");
  const seen = [];
  DbTreeDataProvider.onFilterChanged((text) => seen.push(text));

  await DbTreeDataProvider.setFilter("  mongo  ");
  assert.strictEqual(provider.currentFilter, "mongo", "the filter should be trimmed");
  assert.deepStrictEqual(seen, ["mongo"], "listeners should hear the trimmed value");
  assert.deepStrictEqual((await provider.getChildren()).map((n) => n.name), ["prod-mongo"]);

  await DbTreeDataProvider.setFilter("");
  assert.strictEqual(provider.currentFilter, "");
  assert.strictEqual((await provider.getChildren()).length, 2);

  console.log("filterView: a permanent box above the tree, no dialog and no icon");
})();
