// Deleting or renaming a key from the key page left the explorer showing the old state:
// the page knew the key was gone, the tree did not. Every mutation that changes what the
// tree lists must refresh the node that lists it.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const source = fs.readFileSync(path.join(root, "src/model/redis/keyNode.ts"), "utf8");

const handler = (name) => {
  const at = source.indexOf(`}).on`);
  const start = source.indexOf(`"${name}"`);
  assert.ok(start > 0, `the ${name} handler exists`);
  return source.slice(start, source.indexOf(`}).on`, start + 1));
};

const del = handler("del");
assert.match(del, /client\.del\(/, "the key is deleted");
assert.match(del, /refreshParent\(\)/, "the tree is refreshed after the delete");
assert.match(del, /panel\.dispose\(\)/, "the page for a deleted key is closed");

const rename = handler("rename");
assert.match(rename, /client\.rename\(/, "the key is renamed");
assert.match(rename, /refreshParent\(\)/, "the tree is refreshed after the rename");
assert.match(rename, /panel\.title =/, "the tab title follows the new name");
assert.ok(!/this\.detail\(\)/.test(rename), "renaming does not open a second tab");

// the reload button re-reads into the same panel; detail() would open another one
const refresh = handler("refresh");
assert.match(refresh, /readKeyDetail\(client, this\.label\)/, "reload re-reads the key");
assert.ok(!/this\.detail\(\)/.test(refresh), "reload does not open a second tab");

// one reader for both, so the page and the reload cannot drift apart
assert.match(source, /import \{[^}]*readKeyDetail[^}]*\} from "\.\/redisKeyValue"/, "one reader builds the payload");
assert.ok(!/readDetail\(name/.test(source), "the reader lives in the module now, not in the node");
assert.match(source, /private refreshParent\(\): void \{[\s\S]*?reload\(this\.parent\)/, "the parent node is what gets refreshed");

console.log("redisKeyRefresh: deleting and renaming a key refreshes the tree");
