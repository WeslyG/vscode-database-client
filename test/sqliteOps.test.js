// SQLite was missing statements it fully supports: adding a column (as a template), counting
// rows, listing triggers and listing the attached databases. All four are checked against a
// real database file in the test below, so a typo cannot pass.
const assert = require("assert");
const { DatabaseSync } = require("node:sqlite");
const { requireTs } = require("./testSetup");

const { SqliTeDialect } = requireTs("src/service/dialect/sqliteDialect.ts");
const dialect = new SqliTeDialect();

const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT)");
db.exec("CREATE VIEW open_notes AS SELECT id FROM notes");
db.exec("CREATE TRIGGER notes_touch AFTER UPDATE ON notes BEGIN SELECT 1; END;");
db.exec("INSERT INTO notes (title) VALUES ('first'), ('second')");

const rows = (sql) => db.prepare(sql).all();

assert.strictEqual(rows(dialect.showSchemas())[0].name, "main", "the attached database is listed");
assert.strictEqual(rows(dialect.countSql("main", "notes"))[0]["count(*)"], 2, "count runs");
assert.strictEqual(rows(dialect.showTriggers("main"))[0].name, "notes_touch", "triggers are listed");
assert.ok(rows(dialect.showTriggerSource("main", "notes_touch"))[0]["Create Trigger"].includes("notes_touch"));
assert.ok(dialect.addColumn("notes").startsWith("ALTER TABLE notes ADD COLUMN [column]"), "add column is a template");

// the template is meant to be edited, but it has to be valid SQL once the placeholder is gone
db.exec(dialect.addColumn("notes").replace("[column]", "body"));
assert.ok(rows("SELECT name FROM pragma_table_info('notes')").some((column) => column.name === "body"));

console.log("sqliteOps: the statements SQLite supports are implemented and run");
