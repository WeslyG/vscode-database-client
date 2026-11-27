// The open-branch list is state on disk. It was written as an object once, and the panel
// read it with for..of, which threw during activation: the connection list never rendered
// and the panel showed a spinner forever. State on disk is untrusted input.
const assert = require("assert");
const path = require("path");
const { requireTs } = require("./testSetup");

const { Global } = requireTs("src/common/global.ts");
const { ConnectionListView } = requireTs("src/provider/connectionListView.ts");

const repo = path.resolve(__dirname, "..");
const uri = { fsPath: repo, scheme: "file", path: repo };

function contextWith(stored) {
    const state = new Map();
    if (stored !== undefined) {
        state.set("dbclient.list.expanded", stored);
    }
    return {
        extensionUri: uri,
        globalState: {
            get: (key, fallback) => (state.has(key) ? state.get(key) : fallback),
            update: async (key, value) => state.set(key, value),
        },
        workspaceState: { get: (_k, fallback) => fallback, update: async () => {} },
        subscriptions: [],
    };
}

// a wrong shape must not throw during activation
for (const stored of [{}, "not-a-list", 42, null, [{ uid: "x" }], ["ok-uid"]]) {
    const view = new ConnectionListView(uri, contextWith(stored));
    assert.ok(view, `a stored ${JSON.stringify(stored)} must not stop the panel from opening`);
}

// a valid list is restored
const restored = new ConnectionListView(uri, contextWith(["a/b", 7, "c"]));
assert.deepStrictEqual([...restored.expanded], ["a/b", "c"], "strings are kept, junk is dropped");

console.log("listState: a malformed expanded list does not break activation");
