// What the Elasticsearch query editor offers after a slash: the REST spec turned into a router,
// and the walk from the typed path to the list of suggestions. Both used to live in the completion
// provider with no test, and both had a defect: the build mutated the imported spec, and the alias
// list was looked up on the wrong node.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, vscodeStub, root } = require("./testSetup");

const { buildRestSpecRouter, findPathNode, suggestionsOf } = requireTs("src/model/es/provider/restRouter.ts");
const { ElasticCompletionItemProvider } = requireTs("src/model/es/provider/ElasticCompletionItemProvider.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// the endpoint map of the bundled version, passed in the shape buildRestSpecRouter documents:
// the test loader nests a directory import one level deeper than webpack does, so the router is
// built from the endpoints themselves and handed to the provider below
const endpoints = requireTs("src/model/es/provider/rest-spec/v6_0_0/index.ts").default;
const spec = { "6.0.0": { default: endpoints } };
const routers = buildRestSpecRouter(spec);
const router = routers["6.0.0"];

// --- the spec becomes a router with the method on the first level
assert.ok(router, "the bundled version is routed");
assert.ok(router.child.GET, "GET is a level of its own");
assert.ok(router.child.POST, "and so is POST");
assert.strictEqual(router.child.PATCH, undefined, "the bundled spec has no PATCH");
{
    const segments = Object.keys(router.child.GET.child);
    for (const segment of ["_cat", "_alias", "_search", "_analyze", "_count"]) {
        assert.ok(segments.includes(segment), `the fixed segment ${segment} is in child by name`);
    }
}
assert.strictEqual(router.child.GET.children[0].name, "index", "the variable segment keeps its name in children");

// --- the build does not touch the imported spec any more
{
    assert.ok(spec["6.0.0"].default._common, "the _common entry survives a build");
    const search = spec["6.0.0"].default.search;
    assert.ok(!search.url.params || !("pretty" in search.url.params), "the common parameters are not written into the endpoint");
    // a second build has to produce the same routes: with the old delete the second one lost _common
    const again = buildRestSpecRouter(spec)["6.0.0"];
    assert.ok(again.child.GET, "a second build still routes");
    assert.deepStrictEqual(Object.keys(again.child.GET.child).sort(), Object.keys(router.child.GET.child).sort(), "the second build is the same as the first");
    // and the merged parameters are still reachable through the router, where the query completion reads them
    const matched = again.match("GET/_search");
    assert.ok(matched && matched.node.spec.url.params.pretty, "the common parameters reach the endpoint description");
}

// --- the walk from the typed path to a node
assert.strictEqual(findPathNode(router, "GET", []).node, router.child.GET, "an empty path is the method node");
assert.strictEqual(findPathNode(router, "GET", ["_cat"]).node.string, "_cat");
assert.strictEqual(findPathNode(router, "GET", ["_cat", "indices"]).node.string, "indices");
assert.strictEqual(findPathNode(router, "GET", ["my-index"]).node.name, "index", "an unknown segment is the variable one");
assert.strictEqual(findPathNode(router, "GET", ["my-index"]).node.child._search, router.child.GET.children[0].child._search, "and the variable node has the rest of the path");
assert.strictEqual(findPathNode(router, "GET", ["_cat"]).previous, router.child.GET, "the previous node is kept");
assert.strictEqual(findPathNode(router, "PATCH", ["_cat"]).node, undefined, "a method the spec does not have reaches nothing");
assert.strictEqual(findPathNode(undefined, "GET", []).node, undefined, "no router is no node");

// --- what can follow a node
assert.deepStrictEqual(suggestionsOf(undefined), { labels: [] }, "nothing follows nothing");
{
    const root = suggestionsOf(router.child.GET);
    assert.ok(root.labels.includes("_cat"), "the fixed segments are offered");
    assert.ok(root.labels.includes("_search"));
    assert.strictEqual(root.variable, "index", "and the variable segment is named");
}
{
    const cat = suggestionsOf(router.child.GET.child._cat);
    assert.ok(cat.labels.includes("indices"), "below _cat the cat endpoints follow");
    assert.strictEqual(cat.variable, undefined, "nothing below _cat is a variable");
}
{
    const belowIndices = findPathNode(router, "GET", ["_cat", "indices"]).node;
    const suggestion = suggestionsOf(belowIndices);
    assert.strictEqual(suggestion.variable, "index", "below _cat/indices an index name follows");
    assert.deepStrictEqual(suggestion.labels.filter((label) => label.length), [], "and no fixed segment does");
}

// --- the provider, as a person meets it: a path ending in a slash offers the next segment
const withEditor = (text) => {
    const lines = text.split("\n");
    const document = { lineCount: lines.length, lineAt: (index) => ({ lineNumber: index, text: lines[index] }) };
    vscodeStub.window.activeTextEditor = { document, selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } };
    return lines;
};

(async () => {
    const provider = new ElasticCompletionItemProvider();
    // the router the provider would build from the bundle, built here from the same endpoints
    provider.restSpec = routers;

    withEditor("GET /");
    {
        const items = await provider.provideCompletionItems(undefined, new vscodeStub.Position(0, 6), undefined);
        const labels = items.map((item) => item.label);
        assert.ok(labels.includes("_cat"), "GET / offers the fixed segments");
        assert.ok(labels.includes("_search"));
    }

    withEditor("GET /_cat/");
    {
        const items = await provider.provideCompletionItems(undefined, new vscodeStub.Position(0, 10), undefined);
        assert.ok(items.map((item) => item.label).includes("indices"), "GET /_cat/ offers indices");
    }

    // GET /_alias/ used to offer the literal <name>: the alias branch looked at the parent node
    withEditor("GET /_alias/");
    {
        const items = await provider.provideCompletionItems(undefined, new vscodeStub.Position(0, 12), undefined);
        assert.ok(!items.some((item) => item.label === "<name>"), "GET /_alias/ does not offer the literal <name>");
    }

    // a path that is not at a slash offers nothing from the path completer
    withEditor("GET /_cat/indices");
    {
        const items = await provider.provideCompletionItems(undefined, new vscodeStub.Position(0, 17), undefined);
        assert.deepStrictEqual(items, [], "no completion in the middle of a path");
    }

    // --- the provider is thin now: no router building, no vscode ranges of its own
    {
        const source = read(path.join("src", "model", "es", "provider", "ElasticCompletionItemProvider.ts"));
        assert.ok(!/buildRestSpecRouter\(\)/.test(source), "the provider does not build the router itself");
        assert.ok(!/delete endpointDescriptions\._common/.test(source), "the spec is not mutated");
        assert.match(source, /buildRestSpecRouter\(require\('\.\/rest-spec'\)\.default\)/, "the router comes from the module");
        assert.match(source, /findPathNode\(restSpec, esMatch\.Method\.Text, parts\)/, "the walk comes from the module");
    }

    console.log("esRestRouter: the spec becomes a router without mutation, and the walk offers the right segments");
})();
