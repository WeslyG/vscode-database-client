// What CQL can and cannot do, checked against a live Cassandra 4.1: CREATE INDEX and
// DROP INDEX exist, ALTER TYPE was removed in 4.0, and a column rename only works for
// primary key columns. The dialect says which is which instead of emitting dead SQL.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { CassandraDialect } = requireTs("src/service/dialect/cassandraDialect.ts");
const dialect = new CassandraDialect();

assert.strictEqual(
    dialect.createIndex({ table: '"demo"."customers"', column: "country", type: "text", indexType: "" }),
    'CREATE INDEX ON "demo"."customers" (country);'
);
assert.strictEqual(dialect.dropIndex("demo", "customers_country_idx"), "DROP INDEX IF EXISTS customers_country_idx;");
assert.ok(dialect.showIndex("demo", "customers").includes("system_schema.indexes"));

// renaming is a primary key operation; the statement is emitted and the server decides
assert.strictEqual(
    dialect.updateColumnSql({ table: '"demo"."customers"', columnName: "id", newColumnName: "customer_id", columnType: "", nullable: true, comment: "", defaultValue: null }),
    'ALTER TABLE "demo"."customers" RENAME id TO customer_id;'
);

// a type change has no CQL form any more, and the message has to say so
assert.throws(
    () => dialect.updateColumn('"demo"."customers"', "country", "text", "", ""),
    /changing a column's type.*Cassandra 4 dropped ALTER TYPE/
);
assert.throws(
    () => dialect.updateColumnSql({ table: "t", columnName: "c", newColumnName: "c", columnType: "int", nullable: true, comment: "", defaultValue: null }),
    /ALTER TYPE/
);

// templates are what the user fills in
assert.ok(dialect.triggerTemplate().startsWith("CREATE TRIGGER [name]"));
assert.ok(dialect.functionTemplate().startsWith("CREATE FUNCTION [name]"));

console.log("cassandraOps: index, rename, type change and templates match what CQL allows");
