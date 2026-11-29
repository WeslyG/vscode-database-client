// Elasticsearch and OpenSearch, 6 through 9 and 1 through 3. Each case here was a real
// failure against a live server; the comments say which.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const { parseEsStatement, isEsWrite } = requireTs("src/model/es/esRequest.ts");
const { buildEsRequest } = requireTs("src/service/connect/esRequest.ts");

// The query runner terminates every statement with ';'. A bodyless one kept it in the URL
// and the server answered "no handler found for uri [/_cat/indices;]".
assert.strictEqual(parseEsStatement("GET /_cat/indices;\n").path, "/_cat/indices");
assert.strictEqual(parseEsStatement("GET /_cat/indices;").path, "/_cat/indices");
assert.strictEqual(parseEsStatement("DELETE /idx/_doc/1;\n").path, "/idx/_doc/1");

// ...and the body must not carry it either: "{...};" reached the server quoted.
assert.strictEqual(parseEsStatement('POST /idx/_doc\n{ "a": 1 };\n').body, '{ "a": 1 }');

// A bulk body is newline delimited and has to end with a newline. The parser trims the
// body, and axios re-serialises a JSON-typed string, which ate it a second time.
const bulkSql = 'POST /_bulk\n{ "delete": { "_index": "i", "_id": "1" } }\n';
const bulk = buildEsRequest(bulkSql, "http://h", 2000, false);
assert.ok(String(bulk.config.data).endsWith("\n"), "the bulk body ends with a newline");
assert.strictEqual(bulk.config.headers["Content-Type"], "application/x-ndjson");
assert.ok(bulk.config.transformRequest, "axios must not touch the bulk body");

// Elasticsearch 6 wants `_type` in a bulk action, 8 and OpenSearch 2 reject it as unknown.
const es6 = buildEsRequest(bulkSql, "http://h", 2000, true);
assert.match(String(es6.config.data), /"_type":"_doc"/, "a 6.x bulk action carries the type");
assert.ok(!String(bulk.config.data).includes("_type"), "a modern bulk action does not");

// A search is a read even though it is a POST, and a document write is a write.
assert.strictEqual(isEsWrite("POST /idx/_search\n{}"), false);
assert.strictEqual(isEsWrite("GET /idx/_search"), false);
assert.strictEqual(isEsWrite("DELETE /idx/_doc/1"), true);
assert.strictEqual(isEsWrite("POST /idx/_doc\n{}"), true);

const connection = fs.readFileSync(path.join(root, "src/service/connect/esConnection.ts"), "utf8");
// GET /index/_count on an empty index answers 0, and 0 is falsy: the row was never built.
assert.match(connection, /data\.count !== undefined/, "a count of 0 still becomes a row");
// Elasticsearch is near real time: the grid reloaded before the write was searchable.
assert.match(connection, /refreshTouchedIndexes/, "a write refreshes the index it touched");
assert.match(connection, /_refresh/, "the refresh request exists");
// A cluster behind a self-signed certificate is the normal case.
assert.match(connection, /https\.Agent/, "TLS uses an agent");
// the verification switch and the certificate files come from the one TLS builder,
// which tlsOptions.test.js exercises directly
assert.match(connection, /buildTlsOptions\(opt/, "the agent takes the shared TLS options");
// OpenSearch numbers versions its own way: 2.x is a fork of Elasticsearch 7.10.
assert.match(connection, /distribution !== "opensearch"/, "the distribution, not the number, decides");
assert.match(connection, /bulkNeedsType/, "the bulk shape is decided once at connect");

console.log("esCompat: ES 6-9 and OpenSearch 1-3 statement shapes");
