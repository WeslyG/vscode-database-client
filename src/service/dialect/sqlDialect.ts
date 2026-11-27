import { CreateIndexParam } from "./param/createIndexParam";
import { AddColumnParam } from "./param/addColumnParam";
import { UpdateColumnParam } from "./param/updateColumnParam";
import { UpdateTableParam } from "./param/updateTableParam";

/**
 * Dialects return `null` when the backend has no equivalent statement.
 * The declared return type stays `string` because callers pass the result
 * straight into execute(), while the `null` value itself is asserted by tests.
 */
export function noStatement(): string {
    return null as unknown as string;
}

/**
 * The dialect cannot express this operation. The message names the database and what was
 * asked for: the old text was "Method not implemented.", which told the user nothing about
 * why the action failed or what the backend does support.
 */
export function unsupported(database: string, operation: string): never {
    throw new Error(`${database} does not support ${operation}.`);
}

export abstract class SqlDialect {
    dropIndex(table: string, indexName: string): string {
        return unsupported("This dialect", "dropping an index");
    }
    addColumnSql(updateColumnParam: AddColumnParam): string {
        return unsupported("This dialect", "adding a column");
    }
    updateColumnSql(updateColumnParam: UpdateColumnParam): string {
        return unsupported("This dialect", "changing a column");
    }
    showIndex(database: string, table: string): string { return noStatement(); }
    createIndex(createIndexParam: CreateIndexParam): string { return noStatement() };
    showDatabases(): string { return noStatement(); }
    abstract updateColumn(table: string, column: string, type: string, comment: string, nullable: string): string;
    abstract showSchemas(): string;
    abstract showTables(database: string): string;
    abstract addColumn(table: string): string;
    abstract showColumns(database: string, table: string): string;
    abstract showViews(database: string): string;
    abstract showUsers(): string;
    abstract createUser(): string;
    abstract showTriggers(database: string): string;
    abstract showProcedures(database: string): string;
    abstract showFunctions(database: string): string;
    abstract buildPageSql(database: string, table: string, pageSize: number): string;
    abstract countSql(database: string, table: string): string;
    abstract createDatabase(database: string): string;
    abstract truncateDatabase(database: string): string;
    abstract updateTable(update: UpdateTableParam): string;
    abstract showTableSource(database: string, table: string): string;
    abstract showViewSource(database: string, table: string): string;
    abstract showProcedureSource(database: string, name: string): string;
    abstract showFunctionSource(database: string, name: string): string;
    abstract showTriggerSource(database: string, name: string): string;
    abstract tableTemplate(): string;
    abstract viewTemplate(): string;
    abstract procedureTemplate(): string;
    abstract triggerTemplate(): string;
    abstract functionTemplate(): string;
    abstract processList(): string;
    abstract variableList(): string;
    abstract statusList(): string;
    pingDataBase(database: string): string {
        return noStatement();
    }
    dropTriggerTemplate(name: string): string {
        return `DROP TRIGGER IF EXISTS ${name}`
    }
}

