import { UpdateTableParam } from "./param/updateTableParam";
import { SqlDialect, unsupported } from "./sqlDialect";

export class SqliTeDialect extends SqlDialect{
    updateColumn(table: string, column: string, type: string, comment: string, nullable: string): string {
        return unsupported("SQLite", "changing a column");
    }
    showIndex(database: string, table: string):string{
        return `SELECT name index_name FROM sqlite_master WHERE type='index' and tbl_name='${table}' `;
    }
    dropIndex(table: string, indexName: string): string {
        return `DROP INDEX ${indexName};`
    }
    showSchemas(): string {
        // a SQLite connection is one file; ATTACH adds more, and pragma_database_list
        // lists them all with the name the rest of the tree uses
        return `SELECT name FROM pragma_database_list;`;
    }
    showTables(database: string): string {
        return `SELECT name, type FROM sqlite_master WHERE type='table' AND name <> 'sqlite_sequence' AND name <> 'sqlite_stat1' ORDER BY type ASC, name ASC;`;
    }
    addColumn(table: string): string {
        // the tree opens this as a template for the user to finish
        return `ALTER TABLE ${table} ADD COLUMN [column] TEXT;`;
    }
    showColumns(database: string, table: string): string {
        return `PRAGMA table_info(${table})`;
    }
    showViews(database: string): string {
        return `SELECT name, type FROM sqlite_master WHERE type='view' AND name <> 'sqlite_sequence' AND name <> 'sqlite_stat1' ORDER BY type ASC, name ASC;`;
    }
    showUsers(): string {
        return unsupported("SQLite", "listing users");
    }
    createUser(): string {
        return unsupported("SQLite", "creating a user");
    }
    showTriggers(database: string): string {
        return `SELECT name, tbl_name FROM sqlite_master WHERE type='trigger' ORDER BY name;`;
    }
    showProcedures(database: string): string {
        return unsupported("SQLite", "listing procedures");
    }
    showFunctions(database: string): string {
        return unsupported("SQLite", "listing functions");
    }
    buildPageSql(database: string, table: string, pageSize: number): string {
        return `SELECT * FROM ${table} LIMIT ${pageSize};`;
    }
    countSql(database: string, table: string): string {
        return `SELECT count(*) FROM ${table};`;
    }
    createDatabase(database: string): string {
        return unsupported("SQLite", "creating a database");
    }
    truncateDatabase(database: string): string {
        return unsupported("SQLite", "truncating every table of a database");
    }
    updateTable(update: UpdateTableParam): string {
        return unsupported("SQLite", "altering a table");
    }
    showTableSource(database: string, table: string): string {
        return `SELECT sql AS "Create Table" FROM sqlite_master where name='${table}' and type='table';`
    }
    showViewSource(database: string, table: string): string {
        return `SELECT sql AS "Create View" FROM sqlite_master where name='${table}' and type='view';`
    }
    showProcedureSource(database: string, name: string): string {
        return unsupported("SQLite", "reading a procedure definition");
    }
    showFunctionSource(database: string, name: string): string {
        return unsupported("SQLite", "reading a function definition");
    }
    showTriggerSource(database: string, name: string): string {
        return `SELECT sql AS "Create Trigger" FROM sqlite_master where name='${name}' and type='trigger';`;
    }
    tableTemplate(): string {
        return `CREATE TABLE [name](  
    id INTEGER NOT NULL primary key,
    [column] TEXT
);`
    }
    viewTemplate(): string {
        return `CREATE VIEW [name]
AS
SELECT * FROM ...;`
    }
    procedureTemplate(): string {
        return unsupported("SQLite", "a procedure template");
    }
    triggerTemplate(): string {
        return unsupported("SQLite", "a trigger template");
    }
    functionTemplate(): string {
        return unsupported("SQLite", "a function template");
    }
    processList(): string {
        return unsupported("SQLite", "listing processes");
    }
    variableList(): string {
        return unsupported("SQLite", "listing variables");
    }
    statusList(): string {
        return unsupported("SQLite", "listing status values");
    }

}