// The panel draws its own context menu, and which entries appear is decided by the `when`
// clauses in connectionMenu.json. Those clauses compare against the view id, and every S3
// entry named a view that no longer exists ("activitybar.dbclient.sql"), so right-clicking a
// bucket, a folder or an object showed an empty menu: no upload, no download, no delete.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const menu = JSON.parse(fs.readFileSync(path.join(root, "src/common/connectionMenu.json"), "utf8"));
const viewSource = fs.readFileSync(path.join(root, "src/provider/connectionListView.ts"), "utf8");

const viewType = /static readonly viewType = "([^"]+)"/.exec(viewSource)[1];

// the ids the extension actually contributes, straight from package.json
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const contributed = new Set();
for (const views of Object.values(pkg.contributes.views)) {
    for (const view of views) contributed.add(view.id);
}

assert.ok(contributed.has(viewType), `the panel's view id ${viewType} is contributed`);

// every view the menu talks about must be that one view
for (const entry of menu) {
    if (!entry.when) continue;
    for (const match of entry.when.matchAll(/view == ([A-Za-z0-9_.-]+)/g)) {
        assert.strictEqual(match[1], viewType, `${entry.command} is gated on view ${match[1]}, which is not the panel`);
    }
}

// and the S3 actions must be reachable from the node types they act on
const { evaluateWhen } = require("../src/common/whenClause.js");
const commandsFor = (viewItem) => menu
    .filter((entry) => !entry.when || evaluateWhen(entry.when, { viewItem, view: viewType }))
    .map((entry) => entry.command);

for (const command of ["dbclient.s3.object.upload", "dbclient.s3.folder.new", "dbclient.refresh"]) {
    assert.ok(commandsFor("s3Bucket").includes(command), `${command} is offered on a bucket`);
    assert.ok(commandsFor("s3Folder").includes(command), `${command} is offered on a folder`);
}
for (const command of ["dbclient.s3.object.open", "dbclient.s3.object.download", "dbclient.s3.object.delete"]) {
    assert.ok(commandsFor("s3Object").includes(command), `${command} is offered on an object`);
}

console.log(`s3Menu: every menu view id is ${viewType}, and S3 nodes offer their actions`);
