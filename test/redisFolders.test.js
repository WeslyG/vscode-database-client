// The shape of the Redis explorer: which keys become folders and which stay keys.
//
// Two defects lived here: the tree sorted the caller's page in place, and a key without the
// segment of the current level produced a folder named "undefined".
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const { groupKeys, isFolder } = requireTs("src/model/redis/redisFolders.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// --- the top level: one folder per first segment, one key per lone prefix
{
    const groups = groupKeys(["user:1", "user:2", "session:abc", "counter"], 1);
    assert.deepStrictEqual(groups, [
        { prefix: "counter", keys: ["counter"] },
        { prefix: "session", keys: ["session:abc"] },
        { prefix: "user", keys: ["user:1", "user:2"] },
    ], "sorted by prefix, one group per first segment");
    assert.strictEqual(isFolder(groups[0]), false, "one key is a key");
    assert.strictEqual(isFolder(groups[2]), true, "two keys are a folder");
}

// --- the second level splits on the second segment
{
    const groups = groupKeys(["user:1:name", "user:1:mail", "user:2:name"], 2);
    assert.deepStrictEqual(groups, [
        { prefix: "1", keys: ["user:1:mail", "user:1:name"] },
        { prefix: "2", keys: ["user:2:name"] },
    ], "the second segment is the label inside the folder");
}

// --- the caller's array is not touched
{
    const keys = ["b:2", "a:1"];
    const before = [...keys];
    groupKeys(keys, 1);
    assert.deepStrictEqual(keys, before, "grouping does not sort the caller's page in place");
}

// --- a key with no segment at this level is its own group, not a group named "undefined"
{
    const groups = groupKeys(["user:name", "user"], 2);
    assert.deepStrictEqual(groups, [
        { prefix: "user", keys: ["user"] },
        { prefix: "name", keys: ["user:name"] },
    ], "the short key keeps its own name as the label");
    assert.ok(!JSON.stringify(groups).includes("undefined"), "no group is named undefined");
}

// --- a level that was never set is the top level
{
    assert.deepStrictEqual(groupKeys(["a:1", "a:2"], undefined), [{ prefix: "a", keys: ["a:1", "a:2"] }]);
    assert.deepStrictEqual(groupKeys(["a:1", "a:2"], 0), [{ prefix: "a", keys: ["a:1", "a:2"] }], "level 0 is the top level too");
}

// --- nothing in, nothing out
{
    assert.deepStrictEqual(groupKeys([], 1), []);
    assert.deepStrictEqual(groupKeys(undefined, 1), []);
    assert.deepStrictEqual(groupKeys(null, 2), []);
}

// --- a key that is only a separator still groups
{
    const groups = groupKeys([":1", ":2"], 1);
    assert.deepStrictEqual(groups, [{ prefix: "", keys: [":1", ":2"] }], "an empty first segment is still a group");
}

// --- the node uses the module and keeps the two-level rule
{
    const node = read(path.join("src", "model", "redis", "folderNode.ts"));
    assert.match(node, /import \{ groupKeys, isFolder \} from "\.\/redisFolders"/, "the node uses the module");
    assert.doesNotMatch(node, /prefixMap/, "the inline grouping is gone");
    assert.match(node, /parent\.level > 2[\s\S]{0,40}return \[\]/, "deeper than two levels the tree does not split");
    assert.match(node, /new InfoNode\(vscode\.l10n\.t\('no data'\)\)/, "a page that is not there still says so");
}

console.log("redisFolders: grouping by segment, no mutation of the caller's page, no folder named undefined");
