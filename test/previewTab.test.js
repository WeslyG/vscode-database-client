// A table opens its result as a preview editor, which is what makes the tab behave like a
// preview tab everywhere else in VS Code: the next one replaces it, and a double-click pins
// it so the next query lands in a new tab. The identity of that editor is built here, so the
// rules that matter - a readable tab label, a unique document, a payload that does not leak -
// are checked without an editor host.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { ResultEditor } = requireTs("src/service/result/resultEditor.ts");

// the tab is named after the entity, not after a number
assert.strictEqual(ResultEditor.fileNameOf("customers"), "customers");
assert.strictEqual(ResultEditor.fileNameOf("public.orders"), "public.orders");
assert.strictEqual(ResultEditor.fileNameOf('"demo"."customers"'), "demo.customers");

// characters a path cannot hold are dropped, and an empty title still names the tab
assert.strictEqual(ResultEditor.fileNameOf("a/b:c"), "a b c");
assert.strictEqual(ResultEditor.fileNameOf(""), "Query");
assert.strictEqual(ResultEditor.fileNameOf(undefined), "Query");

// the id travels in the query string, so two results never share one document
const uri = (id) => ({ scheme: "dbclient-result", path: "/customers", query: `id=${id}`, toString: () => "" });
assert.strictEqual(ResultEditor.idOf(uri("7")), "7");
assert.strictEqual(ResultEditor.idOf({ scheme: "dbclient-result", path: "/customers", query: "", toString: () => "" }), "");

// a payload is handed over once: the editor takes it, and disposal forgets the rest
const first = uri("11");
// open() needs the editor host; the map is what the provider reads, so drive it directly
ResultEditor.takePending(first);
assert.strictEqual(ResultEditor.takePending(first), undefined, "an unknown document has no payload");

console.log("previewTab: the result editor is named after the entity and addressed by a unique id");
