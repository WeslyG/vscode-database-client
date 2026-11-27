// The query tab used to be called "Query" for everything that was not a table click, so the
// tabs of the same panel were indistinguishable. The statement says what it holds.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { queryTitle } = requireTs("src/service/result/queryTitle.ts");

// what TableNode.openInNew builds, per dialect
assert.strictEqual(queryTitle('SELECT * FROM "demo"."customers" LIMIT 100;'), "demo.customers");
assert.strictEqual(queryTitle("SELECT * FROM `shop`.`orders` LIMIT 100;"), "shop.orders");
assert.strictEqual(queryTitle("SELECT * FROM [dbo].[Users] LIMIT 100;"), "dbo.Users");
assert.strictEqual(queryTitle("SELECT * FROM products LIMIT 100;"), "products");

// writes name their target too
assert.strictEqual(queryTitle('INSERT INTO "demo"."orders" (id) VALUES (1);'), "demo.orders");
assert.strictEqual(queryTitle("UPDATE customers SET name = 'x' WHERE id = 1;"), "customers");

// Elasticsearch has no FROM clause: the index is in the path
assert.strictEqual(queryTitle('GET /products/_search\n{ "query": { "match_all": {} } }'), "products");
assert.strictEqual(queryTitle("GET /orders/_doc/1"), "orders");

// a statement with no target keeps the old name, and so does an empty one
assert.strictEqual(queryTitle("SHOW DATABASES;"), "Query");
assert.strictEqual(queryTitle(""), "Query");
assert.strictEqual(queryTitle("", "Result"), "Result");

// a comment before the statement does not become the name
assert.strictEqual(queryTitle("-- pick the customers\nSELECT * FROM customers;"), "customers");
assert.strictEqual(queryTitle("/* note */ SELECT * FROM orders;"), "orders");

console.log("queryTitle: a tab is named after what it reads or writes");
