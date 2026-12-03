// etcd has no SQL: it keeps a flat keyspace and speaks gRPC, with a JSON gateway over HTTP.
// The connector therefore has to get the wire format right on its own - the base64 keys, the
// prefix range, the token auth - and the query page has to say what it does understand.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs } = require("./testSetup");

const { encodeKey, decodeKey, prefixEnd, createEtcdEndpoint } = requireTs("src/service/connect/etcdConnection.ts");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const source = fs.readFileSync(path.join(root, "src/service/connect/etcdConnection.ts"), "utf8");

// --- keys travel base64 encoded in both directions
assert.strictEqual(decodeKey(encodeKey("/app/config/db")), "/app/config/db");
assert.strictEqual(decodeKey(encodeKey("ключ/с пробелом")), "ключ/с пробелом");
assert.strictEqual(encodeKey("/a"), Buffer.from("/a", "utf8").toString("base64"));

// --- the end of a prefix range is the prefix with its last byte incremented
assert.strictEqual(decodeKey(prefixEnd("/airdb/")), "/airdb0", "the last byte is incremented, not appended to");
assert.strictEqual(decodeKey(prefixEnd("/airdb")), "/airdc", "the last byte is incremented");
assert.ok("/airdb/config/db" < decodeKey(prefixEnd("/airdb/")), "every key under the prefix sorts before the end");
assert.ok("/airdb/config/db" > "/airdb/", "and after the start");
// the end is a byte operation, not a character one: a two-byte character keeps its first
// byte and gets the last one incremented
assert.strictEqual(prefixEnd("ab\u00ff"), Buffer.from([0x61, 0x62, 0xc3, 0xc0]).toString("base64"));

// --- the endpoint comes from a URL, or from host and port
assert.strictEqual(createEtcdEndpoint({ host: "127.0.0.1", port: 2379 }), "http://127.0.0.1:2379");
assert.strictEqual(createEtcdEndpoint({ host: "127.0.0.1", port: 2379, useSSL: true }), "https://127.0.0.1:2379");
assert.strictEqual(createEtcdEndpoint({ host: "127.0.0.1:2379" }), "http://127.0.0.1:2379");
assert.strictEqual(createEtcdEndpoint({ host: "a:2379,b:2379" }), "http://a:2379", "the first endpoint is used");
assert.strictEqual(createEtcdEndpoint({ connectionUrl: "https://etcd.example:2379" }), "https://etcd.example:2379");
assert.strictEqual(createEtcdEndpoint({ connectionUrl: "etcd.example:2379" }), "http://etcd.example:2379");
assert.strictEqual(createEtcdEndpoint({ host: "" }), "http://127.0.0.1:2379", "a missing host falls back to localhost");

// --- the connector speaks the four verbs, and says so when asked for something else
for (const verb of ["get", "put", "del", "keys"]) {
    assert.ok(source.includes(`case "${verb}"`), `the query page understands ${verb}`);
}
assert.match(source, /does not understand/, "an unknown verb is explained, not silently ignored");
assert.match(source, /\/v3\/kv\/range/, "reads go through the range endpoint");
assert.match(source, /\/v3\/kv\/put/, "writes go through put");
assert.match(source, /\/v3\/kv\/deleterange/, "deletes go through deleterange");
assert.match(source, /\/v3\/auth\/authenticate/, "a password is exchanged for a token");
assert.match(source, /authorization = this\.token/, "the token travels in the Authorization header");
assert.match(source, /buildTlsOptions\(this\.node\)/, "TLS reuses the shared options builder");
assert.match(source, /answerError\(event, cb, error\)/, "a failure is reported once, through the shared helper");

// --- the tree builds itself from the segments of the keys
const keyNode = fs.readFileSync(path.join(root, "src/model/etcd/etcdKeyNode.ts"), "utf8");
assert.match(keyNode, /childEntriesOf\(this\.keyPath, keys\)/, "a key is split into segments by the tree module");
assert.match(read("src/model/etcd/etcdTree.ts"), /rest\.indexOf\("\/"\)/, "the split itself lives in etcdTree");
assert.match(keyNode, /connection\.list\(/, "children come from a prefix list");
assert.match(keyNode, /exceedsPreviewLimit\(/, "a huge value is refused instead of opened");
assert.match(keyNode, /from "@\/model\/valuePreview"/, "and the limit comes from the shared module, not a local copy");
const connectionNode = fs.readFileSync(path.join(root, "src/model/etcd/etcdConnectionNode.ts"), "utf8");
assert.match(connectionNode, /new EtcdKeyNode\("\/"/, "the tree starts at the root key");
assert.match(connectionNode, /applyAvailability/, "an unreachable etcd shows as offline like any other connection");

// --- and the type is registered everywhere it has to be
const constants = fs.readFileSync(path.join(root, "src/common/constants.ts"), "utf8");
assert.match(constants, /ETCD = "Etcd"/, "the type is in the enum");
const registry = fs.readFileSync(path.join(root, "src/service/databaseTypes.ts"), "utf8");
assert.match(registry, /\[DatabaseType\.ETCD\]/, "the registry has a record for it");
assert.match(registry, /new EtcdConnection\(node\)/, "with its connector");
const tree = fs.readFileSync(path.join(root, "src/provider/nodeFactory.ts"), "utf8");
assert.match(tree, /DatabaseType\.ETCD\]: \(key, connectInfo\) => new EtcdConnectionNode/, "the factory builds its connection node");

console.log("etcd: base64 keys, a correct prefix range, token auth and four verbs");
