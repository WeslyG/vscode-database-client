// Elasticsearch writes never say "insert": a document is created with POST /index/_doc,
// replaced with PUT, removed with DELETE. The panel reloads the grid when a write reports
// back, so the detector has to recognise those request lines - and not treat a search as one.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { isEsWrite } = requireTs("src/model/es/esRequest.ts");

assert.strictEqual(isEsWrite("POST /orders/_doc\n{ \"order_id\": \"A-1001\" }"), true, "create");
assert.strictEqual(isEsWrite("PUT /orders/_doc/A-1001\n{ \"status\": \"paid\" }"), true, "replace");
assert.strictEqual(isEsWrite("DELETE /orders/_doc/A-1001"), true, "delete");
assert.strictEqual(isEsWrite("POST /_bulk\n{ \"delete\": { \"_index\": \"orders\", \"_id\": \"A-1001\" } }\n"), true, "bulk");
assert.strictEqual(isEsWrite("POST /orders/_update/A-1001\n{ \"doc\": { \"status\": \"paid\" } }"), true, "update");

assert.strictEqual(isEsWrite("POST /orders/_search\n{ \"query\": { \"match_all\": {} } }"), false, "search");
assert.strictEqual(isEsWrite("GET /orders/_doc/A-1001"), false, "read");
assert.strictEqual(isEsWrite("GET /_cat/indices"), false, "catalog read");
assert.strictEqual(isEsWrite("POST /orders/_count"), false, "count");
assert.strictEqual(isEsWrite(""), false, "empty");

console.log("esWrite: document writes are recognised, searches are not");
