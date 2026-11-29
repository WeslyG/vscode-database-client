// Redis, KeyDB, Dragonfly and Valkey share one protocol and one connector, so they are
// aliases of a single database type rather than four entries. Search has to find a Redis
// connection under any of those names, in the type picker and in the tree filter alike.
const assert = require("assert");
const { aliasesOf, typeMatches, displayTypeName, DB_TYPE_ALIASES } = require("../src/common/databaseAliases.js");
const readConnectSource = require("./connectSource");

assert.deepStrictEqual(aliasesOf("Redis"), ["KeyDB", "Dragonfly", "Valkey"]);
assert.deepStrictEqual(aliasesOf("MySQL"), [], "a type without aliases must return an empty list");
assert.deepStrictEqual(aliasesOf(undefined), []);
assert.strictEqual(displayTypeName("Redis"), "Redis / KeyDB / Dragonfly / Valkey");
assert.strictEqual(displayTypeName("MySQL"), "MySQL");

// every alias finds Redis, in any case and as a fragment
for (const needle of ["redis", "keydb", "KeyDB", "dragonfly", "DRAGON", "valkey", "val"]) {
  assert.ok(typeMatches("Redis", needle), `"${needle}" should find Redis`);
}
// and does not drag in other types
for (const needle of ["mysql", "postgres", "mongo", "oracle"]) {
  assert.ok(!typeMatches("Redis", needle), `"${needle}" must not match Redis`);
}
for (const needle of ["redis", "keydb", "dragonfly", "valkey"]) {
  assert.ok(!typeMatches("MySQL", needle), `"${needle}" must not match MySQL`);
}
// no query means no filtering
assert.ok(typeMatches("MySQL", ""), "an empty query matches everything");
assert.ok(typeMatches("MySQL", "   "));
assert.ok(!typeMatches(undefined, "redis"), "a node without a type never matches");

// the aliases live on the three families that share a connector
assert.deepStrictEqual(Object.keys(DB_TYPE_ALIASES).sort(), ["Cassandra", "ElasticSearch", "PostgreSQL", "Redis"]);

// ScyllaDB speaks CQL and the same driver, so it is Cassandra under another name
assert.deepStrictEqual(aliasesOf("Cassandra"), ["ScyllaDB"]);
for (const needle of ["scylla", "ScyllaDB", "SCYLLA"]) {
  assert.ok(typeMatches("Cassandra", needle), `"${needle}" should find Cassandra`);
}
assert.strictEqual(displayTypeName("Cassandra"), "Cassandra / ScyllaDB");
assert.ok(typeMatches("Cassandra", "cassandra"), "a Cassandra connection is still found by its own name");
assert.ok(!typeMatches("Cassandra", "opensearch"), "Cassandra must not answer to OpenSearch");
assert.ok(!typeMatches("ElasticSearch", "scylla"), "ElasticSearch must not answer to ScyllaDB");

// ElasticSearch answers to OpenSearch with the same connector
assert.deepStrictEqual(aliasesOf("ElasticSearch"), ["OpenSearch"]);
for (const needle of ["opensearch", "OpenSearch", "open"]) {
  assert.ok(typeMatches("ElasticSearch", needle), `"${needle}" should find ElasticSearch`);
}
assert.ok(!typeMatches("ElasticSearch", "redis"), "OpenSearch must not drag Redis in");
assert.ok(!typeMatches("Redis", "opensearch"), "Redis must not answer to OpenSearch");
assert.strictEqual(displayTypeName("ElasticSearch"), "ElasticSearch / OpenSearch");

// Greenplum speaks the PostgreSQL wire protocol, so it is PostgreSQL under another name
assert.deepStrictEqual(aliasesOf("PostgreSQL"), ["Greenplum"]);
for (const needle of ["greenplum", "Greenplum", "green"]) {
  assert.ok(typeMatches("PostgreSQL", needle), `"${needle}" should find PostgreSQL`);
}
assert.strictEqual(displayTypeName("PostgreSQL"), "PostgreSQL / Greenplum");
assert.ok(!typeMatches("MySQL", "greenplum"), "MySQL must not answer to Greenplum");
assert.ok(typeMatches("PostgreSQL", "postgres"), "a PostgreSQL connection is still found by its own name");

// the tree filter and the picker both go through the shared helpers
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "..");
const tree = fs.readFileSync(path.join(root, "src/provider/treeDataProvider.ts"), "utf8");
assert.ok(tree.includes("aliasesOf(node.dbType)"), "the tree filter must consider the aliases");
const form = readConnectSource();
assert.ok(form.includes("typeMatches(item, needle)"), "the type picker must filter through typeMatches");
assert.ok(form.includes("aliasesOf(dbType)"), "the type picker must show the aliases");
// and keeps them visible once the type is selected, not only inside the open list
assert.ok(form.includes("db-trigger__aliases"), "the selected type must keep its aliases in view");
assert.ok(/db-trigger__aliases[\s\S]{0,200}aliasesOf\(connectionOption\.dbType\)/.test(form), "the trigger reads the aliases of the selected type");

console.log("databaseAliases: Redis answers to KeyDB/Dragonfly/Valkey, ElasticSearch to OpenSearch, Cassandra to ScyllaDB, PostgreSQL to Greenplum");
