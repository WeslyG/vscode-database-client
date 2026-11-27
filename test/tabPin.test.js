// The query tab is a reusable slot until the user pins it. Double-clicking a tab pins it in
// VS Code, webview tabs included, so the pin is the signal: while it is absent every query
// replaces the contents, and once it is present the next query opens a tab of its own.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { ViewManager } = requireTs("src/common/viewManager.ts");

const webview = (viewType, isPinned) => ({ input: { viewType }, isPinned });

assert.strictEqual(ViewManager.isPinnedTab([webview("Query", false)], "Query"), false, "an unpinned tab is the reusable slot");
assert.strictEqual(ViewManager.isPinnedTab([webview("Query", true)], "Query"), true, "a pinned tab keeps its contents");
assert.strictEqual(ViewManager.isPinnedTab([], "Query"), false, "no tab yet means the slot is free");
assert.strictEqual(ViewManager.isPinnedTab([webview("Other", true)], "Query"), false, "another panel's pin does not count");

// two tabs of the same type can exist after a pin: the pinned one decides
assert.strictEqual(
    ViewManager.isPinnedTab([webview("Query", true), webview("Query", false)], "Query"),
    true,
    "a pinned tab anywhere keeps the slot"
);

// a tab whose input is not a webview (a text editor) is ignored
assert.strictEqual(ViewManager.isPinnedTab([{ input: { uri: {} }, isPinned: true }], "Query"), false);

console.log("tabPin: a tab is reused until it is pinned, then the next query takes a new one");
