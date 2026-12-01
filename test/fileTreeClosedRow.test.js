const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { requireTs, vscodeStub, root } = require("./testSetup");

requireTs("src/provider/treeDataProvider.ts");
const { SmbConnectionNode } = requireTs("src/model/smb/smbConnectionNode.ts");

// a saved share that was never opened: disable is undefined, the row says "closed"
const saved = { key: "smb1", name: "alpha-smb", dbType: "SMB", host: "127.0.0.1", port: 59445, user: "airdb", database: "share" };
const row = new SmbConnectionNode("smb1", saved);

assert.equal(row.collapsibleState, vscodeStub.TreeItemCollapsibleState.None, "a closed share has no chevron");
assert.match(String(row.description), /closed/, "and says so");
assert.ok(row.command, "but it must still be openable by a click");
assert.equal(row.command.command, "dbclient.connection.open", "with the open-connection command");

// an open share keeps its chevron and has no command forced on it
const open = new SmbConnectionNode("smb2", { ...saved, key: "smb2", disable: false });
assert.equal(open.collapsibleState, vscodeStub.TreeItemCollapsibleState.Collapsed, "an open share is expandable");

// the status bar announces a dead share: a file tree has no active editor to carry it
const { Global } = requireTs("src/common/global.ts");
const { AvailabilityRegistry } = requireTs("src/service/connect/availability.ts");
assert.equal(typeof Global.showDeadFileTree, "function", "the status bar can show a dead share");
assert.equal(typeof Global.hideStatusBar, "function", "and take it away again");
AvailabilityRegistry.markOffline(row.getConnectId(), new Error("share is gone"), 1, 0);
assert.equal(Global.showDeadFileTree(row), true, "an offline share is shown in the status bar");
AvailabilityRegistry.markOnline(row.getConnectId());
assert.equal(Global.showDeadFileTree(row), false, "a live one is not");

const tree = fs.readFileSync(path.join(root, "src", "provider", "treeDataProvider.ts"), "utf8");
assert.match(tree, /isFileTreeContext\(node\.contextValue\)/, "the tree routes file-tree failures to the status bar");
assert.match(tree, /Global\.showDeadFileTree\(node\)/, "and shows them");
assert.match(tree, /Global\.hideStatusBar\(\)/, "and hides the warning once the share answers again");

console.log("fileTreeClosedRow: a closed share is clickable and a dead one reaches the status bar");
