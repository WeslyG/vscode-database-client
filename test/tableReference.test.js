// The result page decides whether to show the table UI by looking the table up in the tree.
// A qualified name in the SQL has to be reduced to the label the tree knows, or the lookup
// fails and the page falls back to a plain query view - which is what a quoted Cassandra
// table ("demo"."customers") did.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { parseTableReference: parse } = requireTs("src/common/tableReference.js");

assert.deepStrictEqual(parse('"demo"."customers"'), { schema: "demo", table: "customers" });
assert.deepStrictEqual(parse("demo.customers"), { schema: "demo", table: "customers" });
assert.deepStrictEqual(parse("`shop`.`orders`"), { schema: "shop", table: "orders" });
assert.deepStrictEqual(parse("[shop].[orders]"), { schema: "shop", table: "orders" });
assert.deepStrictEqual(parse("customers"), { schema: undefined, table: "customers" });
// the SQL that reaches the parser ends with a limit clause or a semicolon
assert.deepStrictEqual(parse('"demo"."customers";'), { schema: "demo", table: "customers" });
assert.deepStrictEqual(parse("customers)"), { schema: undefined, table: "customers" });
// a name with a dot inside quotes is one part, not two
assert.deepStrictEqual(parse('"my.schema"."my.table"'), { schema: "my.schema", table: "my.table" });

console.log("tableReference: a qualified table name reduces to the label the tree knows");
