// Opening a value of etcd or ZooKeeper as a file: the name it gets, whether it is JSON, and the
// size limit. The two tree nodes carried a copy of this each, and the copies had drifted, so one
// module and one test now serve both.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const { MAX_PREVIEW_BYTES, labelFromPath, looksLikeJson, previewFileName, exceedsPreviewLimit } = requireTs("src/model/valuePreview.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// --- the tree label is the last segment of the path
assert.strictEqual(labelFromPath("/app/config/db"), "db");
assert.strictEqual(labelFromPath("/app/config/db/"), "db", "a trailing slash is not a segment");
assert.strictEqual(labelFromPath("app/config"), "config", "a path without a leading slash works too");
assert.strictEqual(labelFromPath("/a//b"), "b", "an empty segment is skipped");
assert.strictEqual(labelFromPath("/"), "/", "the root keeps its name");
assert.strictEqual(labelFromPath("///"), "/");
assert.strictEqual(labelFromPath(""), "/", "an empty path is the root");
assert.strictEqual(labelFromPath(undefined), "/");
assert.strictEqual(labelFromPath("db"), "db", "a single segment is the label");

// --- JSON is what parses, not what starts with a brace
assert.strictEqual(looksLikeJson('{"a":1}'), true);
assert.strictEqual(looksLikeJson("[1,2,3]"), true);
assert.strictEqual(looksLikeJson('  {"a": [1, {"b": null}]}  '), true, "surrounding whitespace is fine");
assert.strictEqual(looksLikeJson("{oops"), false, "a broken brace is not JSON");
assert.strictEqual(looksLikeJson("[1,2"), false);
assert.strictEqual(looksLikeJson("plain text"), false);
assert.strictEqual(looksLikeJson("true"), false, "a bare literal has no file shape of its own");
assert.strictEqual(looksLikeJson(""), false);
assert.strictEqual(looksLikeJson(undefined), false);

// --- the temporary file name: sanitized, and given an extension only when it has none
assert.strictEqual(previewFileName("db", '{"a":1}'), "db.json");
assert.strictEqual(previewFileName("db", "select 1"), "db.txt");
assert.strictEqual(previewFileName("config.yaml", "a: 1"), "config.yaml", "an extension the name brings is kept");
assert.strictEqual(previewFileName("a/b:c*d", "text"), "a_b_c_d.txt", "characters a file name cannot hold are replaced");
assert.strictEqual(previewFileName("", '{"a":1}'), "value.json", "an empty name still gets a file");
assert.strictEqual(previewFileName(undefined, "text"), "value.txt");
assert.strictEqual(previewFileName("/", "text"), "_.txt", "the root path becomes an underscore, not an empty name");

// --- the size limit is 1 MB, and the boundary is the limit itself
assert.strictEqual(MAX_PREVIEW_BYTES, 1024 * 1024);
assert.strictEqual(exceedsPreviewLimit(0), false);
assert.strictEqual(exceedsPreviewLimit(MAX_PREVIEW_BYTES), false, "exactly one megabyte still opens");
assert.strictEqual(exceedsPreviewLimit(MAX_PREVIEW_BYTES + 1), true);

// --- both nodes use the module and keep their own fallback name
for (const [file, fallback] of [
    [path.join("src", "model", "etcd", "etcdKeyNode.ts"), "value"],
    [path.join("src", "model", "zookeeper", "zookeeperZnodeNode.ts"), "root"],
]) {
    const source = read(file);
    assert.match(source, /import \{[^}]*previewFileName[^}]*\} from "@\/model\/valuePreview"/, `${path.basename(file)}: uses the module`);
    assert.match(source, new RegExp(`previewFileName\\(labelFromPath\\([^)]*\\) \\|\\| "${fallback}"`), `${path.basename(file)}: keeps its fallback name "${fallback}"`);
    assert.match(source, /exceedsPreviewLimit\(/, `${path.basename(file)}: uses the shared limit`);
    assert.ok(!/^function (labelFromPath|looksLikeJson)/m.test(source), `${path.basename(file)}: no local copy left`);
    assert.ok(!source.includes("MAX_OPEN_BYTES = 1024 * 1024"), `${path.basename(file)}: the local limit is gone`);
}

console.log("valuePreview: label, JSON detection, file name and the 1 MB limit, shared by etcd and ZooKeeper");
