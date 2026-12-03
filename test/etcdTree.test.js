// The shape of the etcd tree: etcd has no folders, so the tree is built from the segments of flat
// keys. One level of children, sorted, and a name that is both a value and a prefix is a folder.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const { childEntriesOf, etcdBaseOf } = requireTs("src/model/etcd/etcdTree.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// --- the listing prefix always has exactly one trailing slash
assert.strictEqual(etcdBaseOf("/"), "/");
assert.strictEqual(etcdBaseOf(""), "/");
assert.strictEqual(etcdBaseOf(undefined), "/");
assert.strictEqual(etcdBaseOf("/app"), "/app/");
assert.strictEqual(etcdBaseOf("/app/"), "/app/", "a trailing slash is not doubled");
assert.strictEqual(etcdBaseOf("/app///"), "/app/");

// --- the top level: the first segment of every key, a leaf only when nothing follows it
assert.deepStrictEqual(
    childEntriesOf("/", ["/app", "/app/config", "/db", "/z"]),
    [
        { name: "app", isLeaf: false },
        { name: "db", isLeaf: true },
        { name: "z", isLeaf: true },
    ],
    "a name with anything below it is a folder",
);

// --- one level down: the next segment, not the whole path
assert.deepStrictEqual(
    childEntriesOf("/app", ["/app/config", "/app/config/db", "/app/logs"]),
    [
        { name: "config", isLeaf: false },
        { name: "logs", isLeaf: true },
    ],
);

// --- a name that is both a value and a prefix is a folder, in either order
assert.deepStrictEqual(childEntriesOf("/app", ["/app", "/app/config"]), [{ name: "config", isLeaf: true }], "the exact path is not a child of itself");
assert.deepStrictEqual(childEntriesOf("/app", ["/app/x", "/app/x/y"]), [{ name: "x", isLeaf: false }], "value first, folder wins");
assert.deepStrictEqual(childEntriesOf("/app", ["/app/x/y", "/app/x"]), [{ name: "x", isLeaf: false }], "folder first, folder wins");

// --- keys outside the prefix, the prefix itself and empty keys do not invent children
assert.deepStrictEqual(childEntriesOf("/app", ["/application", "/app", "", "/app//"]), [], "nothing here is below /app/");
assert.deepStrictEqual(childEntriesOf("/", ["/a", "/a/b", "/a/b/c"]), [{ name: "a", isLeaf: false }], "only one level is returned");

// --- sorting is by name, and an empty listing is an empty level
assert.deepStrictEqual(
    childEntriesOf("/", ["/b", "/a", "/c"]).map((entry) => entry.name),
    ["a", "b", "c"],
);
assert.deepStrictEqual(childEntriesOf("/", []), []);
assert.deepStrictEqual(childEntriesOf("/", undefined), []);

// --- the node uses the module and keeps the leaf flag
{
    const node = read(path.join("src", "model", "etcd", "etcdKeyNode.ts"));
    assert.match(node, /import \{ childEntriesOf, etcdBaseOf \} from "\.\/etcdTree"/, "the node uses the module");
    assert.ok(!/seen\.set\(name/.test(node), "the inline grouping is gone");
    assert.match(node, /new EtcdKeyNode\(`\$\{base\}\$\{entry\.name\}`, entry\.isLeaf, this\)/, "the entry becomes a node with its leaf flag");
}

console.log("etcdTree: one level from flat keys, folder wins over value, sorted, and nothing invented");
