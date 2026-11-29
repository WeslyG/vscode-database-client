// The index tree reads two answers: the plain-text rows of _cat/indices and the mapping
// JSON. Both changed shape across the versions, and both were checked against live servers;
// these payloads are what those servers actually sent.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { parseCatIndexLine, parseMappingProperties } = requireTs("src/model/es/esTree.ts");

// _cat/indices, verbatim from each server.
const lines = {
  // Elasticsearch 6.8.23
  es6: "green open airdb_probe_1795913666553 vNO8GqV4SreEHCKa1_rZag 1 0 2 0 3.7kb 3.7kb",
  // Elasticsearch 8.17.10: a tenth column, and the columns are padded with spaces
  es8: "green open airdb_probe_1795913836753 EpMX7rdfTRSZ1dOeokjSLA 1 0 0 0  227b  227b  227b",
  // a long name shifts the padding, not the columns
  padded: "yellow open very-long-index-name-here u9F0bQ0hT1qQ 3 1 12345 7 1.2mb 400kb",
};

const es6 = parseCatIndexLine(lines.es6);
assert.deepStrictEqual(es6, { index: "airdb_probe_1795913666553", docsCount: "2", storeSize: "3.7kb" });
const es8 = parseCatIndexLine(lines.es8);
assert.strictEqual(es8.index, "airdb_probe_1795913836753", "the index name is the third column");
assert.strictEqual(es8.docsCount, "0", "an empty index still reads as 0 documents");
assert.strictEqual(es8.storeSize, "227b", "the store size is the ninth column, not the tenth");
const padded = parseCatIndexLine(lines.padded);
assert.deepStrictEqual(padded, { index: "very-long-index-name-here", docsCount: "12345", storeSize: "1.2mb" });
assert.strictEqual(parseCatIndexLine(""), null, "an empty line is not an index");

// _mapping: 6 nests the properties under the mapping type, 7 and later do not.
const es6Mapping = { _doc: { properties: { name: { type: "text" }, count: { type: "long" } } } };
const es7Mapping = { properties: { name: { type: "text" }, count: { type: "long" } } };
for (const [label, payload] of [["6.x", es6Mapping], ["7+", es7Mapping]]) {
  const properties = parseMappingProperties(payload);
  assert.deepStrictEqual(Object.keys(properties).sort(), ["count", "name"], `${label} keeps both fields`);
  assert.strictEqual(properties.name.type, "text");
}
// an index with no fields, and a mapping of a type with no properties
assert.strictEqual(parseMappingProperties({ properties: {} }), undefined, "no fields means no columns");
assert.strictEqual(parseMappingProperties({}), undefined);
assert.strictEqual(parseMappingProperties(undefined), undefined, "a missing mapping is not a crash");

// a field with a keyword sub-field survives as it came
const nested = parseMappingProperties({ properties: { name: { type: "text", fields: { keyword: { type: "keyword" } } } } });
assert.strictEqual(nested.name.fields.keyword.type, "keyword");

console.log("esTreeParse: _cat/indices rows and mappings of 6.x and 7+");
