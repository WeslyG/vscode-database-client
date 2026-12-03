// What the S3 tree does with one object: can it be opened, which icon does it get, how long may a
// presigned URL live. Each of these is a rule the user meets, and the node had them inline.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const {
    MAX_OPEN_BYTES,
    MAX_PRESIGNED_SECONDS,
    BLOCKED_OPEN_EXTENSIONS,
    extensionOf,
    openRefusalOf,
    iconFor,
    presignedExpiryOf,
} = requireTs("src/model/s3/s3ObjectPolicy.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// --- opening: the size limit is 10 MB and the boundary is the limit itself
assert.strictEqual(MAX_OPEN_BYTES, 10 * 1024 * 1024);
assert.strictEqual(openRefusalOf("data.json", 0), undefined);
assert.strictEqual(openRefusalOf("data.json", MAX_OPEN_BYTES), undefined, "exactly 10 MB still opens");
assert.strictEqual(openRefusalOf("data.json", MAX_OPEN_BYTES + 1), "too-large");
assert.strictEqual(openRefusalOf("data.json", undefined), undefined, "an object without a size is tried");

// --- the extension is compared lowercased, so .GZ is the same as .gz
for (const name of ["dump.gz", "setup.EXE", "archive.7z", "lib.jar", "blob.bin", "backup.tar", "assets.zip", "docs.rar", "report.pdf"]) {
    assert.strictEqual(openRefusalOf(name, 100), "blocked-type", `${name} cannot be opened as text`);
}
for (const name of ["notes.txt", "config.yaml", "dump.gz.txt", "no-extension"]) {
    assert.strictEqual(openRefusalOf(name, 100), undefined, `${name} opens`);
}
assert.ok(BLOCKED_OPEN_EXTENSIONS.includes(".gz"), "the list is the exported one");

// --- size wins over the extension: the more useful reason
assert.strictEqual(openRefusalOf("huge.zip", MAX_OPEN_BYTES + 1), "too-large", "a big archive is refused for its size");

// --- extensions
assert.strictEqual(extensionOf("a/b/c.JSON"), ".json", "the last extension, lowercased");
assert.strictEqual(extensionOf("no-extension"), "");
assert.strictEqual(extensionOf(""), "");
assert.strictEqual(extensionOf(undefined), "");
assert.strictEqual(extensionOf(".hidden"), "", "a dot file has no extension of its own");

// --- icons: one per extension, the generic one for the rest
const expectedIcons = {
    "key.pem": "key.svg", "key.pub": "key.svg", "app.ts": "typescript.svg", "server.log": "log.svg",
    "query.sql": "sql.svg", "data.xml": "xml.svg", "page.html": "html.svg", "Main.java": "java.svg",
    "Main.class": "java.svg", "app.js": "javascript.svg", "app.js.map": "javascript.svg",
    "ci.yml": "yaml.svg", "ci.yaml": "yaml.svg", "package.json": "json.svg", "run.sh": "console.svg",
    "app.cfg": "settings.svg", "app.conf": "settings.svg", "a.rar": "zip.svg", "a.zip": "zip.svg",
    "a.7z": "zip.svg", "a.gz": "zip.svg", "a.tar": "zip.svg", "notes.txt": "file.svg",
    "Makefile": "file.svg", "archive.TAR": "zip.svg",
};
for (const [name, icon] of Object.entries(expectedIcons)) {
    assert.strictEqual(iconFor(name), icon, `${name} gets ${icon}`);
}

// --- a presigned URL lives at most seven days, and the default is an hour
assert.strictEqual(MAX_PRESIGNED_SECONDS, 604800);
assert.strictEqual(presignedExpiryOf("3600"), 3600);
assert.strictEqual(presignedExpiryOf(3600), 3600, "a number works as well as a string");
assert.strictEqual(presignedExpiryOf(""), 3600, "an empty answer keeps the default");
assert.strictEqual(presignedExpiryOf(undefined), 3600);
assert.strictEqual(presignedExpiryOf("  60  "), 60, "surrounding spaces are trimmed");
assert.strictEqual(presignedExpiryOf("604800"), 604800, "seven days is allowed");
assert.strictEqual(presignedExpiryOf("604801"), undefined, "one second more is not");
assert.strictEqual(presignedExpiryOf("0"), undefined);
assert.strictEqual(presignedExpiryOf("-1"), undefined);
assert.strictEqual(presignedExpiryOf("abc"), undefined, "text is not a lifetime");
assert.strictEqual(presignedExpiryOf("3600.5"), undefined, "a fraction of a second is not a lifetime either");

// --- the node uses the module and keeps the user-facing messages
{
    const node = read(path.join("src", "model", "s3", "s3ObjectNode.ts"));
    assert.match(node, /import \{ MAX_OPEN_BYTES, iconFor, openRefusalOf, presignedExpiryOf \} from "\.\/s3ObjectPolicy"/, "the node uses the module");
    assert.ok(!/BLOCKED_OPEN_EXTENSIONS/.test(node), "the list is not duplicated in the node");
    assert.ok(!/private getIcon/.test(node), "the icon switch is gone from the node");
    assert.match(node, /refusal === "too-large"[\s\S]{0,200}refusal === "blocked-type"/, "both refusals are explained to the user");
    assert.match(node, /presignedExpiryOf\(expiresInput\)[\s\S]{0,200}between 1 and 604800/, "an invalid lifetime still gets its message");
}

console.log("s3ObjectPolicy: open refusals by size and type, the icon table, and the seven-day presigned limit");
