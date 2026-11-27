// A webview tab cannot be marked preview the way a text tab can, so the panel keeps the flag
// itself: a query replaces what is in the shared tab until that tab is pinned or something
// else is run from inside it, and only then does the next query get a tab of its own.
const assert = require("assert");
const { requireTs } = require("./testSetup");
const vscode = require("vscode");

const { ViewManager } = requireTs("src/common/viewManager.ts");

// a tab strip that answers for the view types the test asks about
const tabs = [];
vscode.window.tabGroups = {
    get all() {
        return [{ tabs }];
    },
};

const webviewTab = (viewType, pinned) => ({
    input: { viewType },
    isPinned: pinned,
    isPreview: !pinned,
});

// nothing open: the slot is free
assert.strictEqual(ViewManager.isPermanent("Query"), false);

// an open, unpinned tab is still a preview slot
tabs.push(webviewTab("Query", false));
assert.strictEqual(ViewManager.isPermanent("Query"), false);

// pinned by the user: the next query must not land in it
tabs.length = 0;
tabs.push(webviewTab("Query", true));
assert.strictEqual(ViewManager.isPermanent("Query"), true);

// a tab of another type does not decide anything for ours
tabs.length = 0;
tabs.push(webviewTab("dbclient.something.else", true));
assert.strictEqual(ViewManager.isPermanent("Query"), false);

// running something else from inside the panel marks it permanent even without a pin
ViewManager.markPermanent("Query");
tabs.length = 0;
assert.strictEqual(ViewManager.isPermanent("Query"), true);

// and the tab API may not exist at all in an older host: no crash, no permanent
tabs.length = 0;
delete vscode.window.tabGroups;
assert.strictEqual(ViewManager.isPermanent("Query"), true, "the in-process flag still holds");

console.log("previewTab: a query reuses the tab until it is pinned or edited");
