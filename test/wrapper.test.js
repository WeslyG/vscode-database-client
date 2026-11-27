// The grid takes the table name from the statement it ran, which for Cassandra and
// PostgreSQL is already quoted: SELECT * FROM "demo"."customers". Quoting that again gave
// """demo"""."""customers""" and the server answered "keyspace demo does not exist", so every
// insert, edit and delete on a quoted name failed while plain names worked.
const assert = require("assert");
const { wrapByDb } = require("./testSetup").requireTs("src/common/wrapper.js");

assert.strictEqual(wrapByDb('"demo"."customers"', "Cassandra"), '"demo"."customers"');
assert.strictEqual(wrapByDb("demo.customers", "Cassandra"), '"demo"."customers"');
assert.strictEqual(wrapByDb('"public"."customers"', "PostgreSQL"), '"public"."customers"');
assert.strictEqual(wrapByDb("public.customers", "PostgreSQL"), '"public"."customers"');
assert.strictEqual(wrapByDb("`shop`.`orders`", "MySQL"), "`shop`.`orders`");
assert.strictEqual(wrapByDb("[dbo].[Users]", "SqlServer"), "[dbo].[Users]");

// a name that needs quoting still gets it
assert.strictEqual(wrapByDb("key", "MySQL"), "`key`");
assert.strictEqual(wrapByDb("my table", "PostgreSQL"), '"my table"');
// a quoted part inside an unquoted name keeps its quotes
assert.strictEqual(wrapByDb('"my table".rows', "PostgreSQL"), '"my table"."rows"');

console.log("wrapper: an already quoted name is not quoted twice");
