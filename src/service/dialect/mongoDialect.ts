import { CreateIndexParam } from "./param/createIndexParam";
import { AddColumnParam } from "./param/addColumnParam";
import { UpdateColumnParam } from "./param/updateColumnParam";
import { UpdateTableParam } from "./param/updateTableParam";
import { SqlDialect, noStatement, unsupported } from "./sqlDialect";

export class MongoDialect implements SqlDialect{
    dropIndex(table: string, indexName: string): string {
        return unsupported("MongoDB", "dropping an index");
    }
    addColumnSql(addColumnParam: AddColumnParam): string {
        return unsupported("MongoDB", "adding a column");
    }
    updateColumnSql(updateColumnParam: UpdateColumnParam): string {
        return unsupported("MongoDB", "changing a column");
    }
    showIndex(database: string, table: string): string {
        return `db('${database}').collection('${table}').indexes();`;
    }
    createIndex(createIndexParam: CreateIndexParam): string {
        let { database, table, column } = createIndexParam;
        let sql = `db('${database}').collection('${table}').createIndex({${column}: 1 });`;
        return sql;
    }
    showSchemas(): string {
        return unsupported("MongoDB", "listing schemas");
    }
    updateTable(update: UpdateTableParam): string {
        return unsupported("MongoDB", "altering a table");
    }
    updateColumn(table: string, column: string, type: string, comment: string, nullable: string): string {
        return unsupported("MongoDB", "changing a column");
    }
    showDatabases(): string {
        return 'show dbs';
    }
    showTables(database: string): string {
        return unsupported("MongoDB", "listing tables");
    }
    addColumn(table: string): string {
        return unsupported("MongoDB", "adding a column");
    }
    showColumns(database: string, table: string): string {
        return unsupported("MongoDB", "listing columns");
    }
    showViews(database: string): string {
        return unsupported("MongoDB", "listing views");
    }
    showSystemViews(database: string): string {
        return unsupported("MongoDB", "listing system views");
    }
    showUsers(): string {
        return unsupported("MongoDB", "listing users");
    }
    createUser(): string {
        return unsupported("MongoDB", "creating a user");
    }
    showTriggers(database: string): string {
        return unsupported("MongoDB", "listing triggers");
    }
    showProcedures(database: string): string {
        return unsupported("MongoDB", "listing procedures");
    }
    showFunctions(database: string): string {
        return unsupported("MongoDB", "listing functions");
    }
    buildPageSql(database: string, table: string, pageSize: number): string {
        return `db('${database}').collection('${table}').find({}).limit(${pageSize}).toArray()`;
    }
    countSql(database: string, table: string): string {
        return unsupported("MongoDB", "counting rows");
    }
    createDatabase(database: string): string {
        let sql = `db(${database}).createCollection("collection")`;
        return sql;
    }
    truncateDatabase(database: string): string {
        return unsupported("MongoDB", "truncating every table of a database");
    }
    renameTable(database: string, tableName: string, newName: string): string {
        return unsupported("MongoDB", "renaming a table");
    }
    showTableSource(database: string, table: string): string {
        return unsupported("MongoDB", "reading a table definition");
    }
    showViewSource(database: string, table: string): string {
        return unsupported("MongoDB", "reading a view definition");
    }
    showProcedureSource(database: string, name: string): string {
        return unsupported("MongoDB", "reading a procedure definition");
    }
    showFunctionSource(database: string, name: string): string {
        return unsupported("MongoDB", "reading a function definition");
    }
    showTriggerSource(database: string, name: string): string {
        return unsupported("MongoDB", "reading a trigger definition");
    }
    tableTemplate(): string {
        return unsupported("MongoDB", "a table template");
    }
    viewTemplate(): string {
        return unsupported("MongoDB", "a view template");
    }
    procedureTemplate(): string {
        return unsupported("MongoDB", "a procedure template");
    }
    triggerTemplate(): string {
        return unsupported("MongoDB", "a trigger template");
    }
    functionTemplate(): string {
        return unsupported("MongoDB", "a function template");
    }
    processList(): string {
        return unsupported("MongoDB", "listing processes");
    }
    variableList(): string {
        return unsupported("MongoDB", "listing variables");
    }
    statusList(): string {
        return unsupported("MongoDB", "listing status values");
    }
    pingDataBase(database: string): string {
        return noStatement();
    }
    dropTriggerTemplate(name: string): string {
        return unsupported("MongoDB", "a trigger drop template");
    }

}