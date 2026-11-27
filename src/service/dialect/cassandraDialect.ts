import { CreateIndexParam } from "./param/createIndexParam";
import { AddColumnParam } from "./param/addColumnParam";
import { UpdateColumnParam } from "./param/updateColumnParam";
import { UpdateTableParam } from "./param/updateTableParam";
import { SqlDialect, noStatement, unsupported } from "./sqlDialect";

/**
 * CQL dialect. Cassandra is not SQL: statements that have no CQL equivalent
 * throw instead of emitting something that would only fail on the server.
 */
export class CassandraDialect extends SqlDialect {
    showDatabases(): string {
        // Cassandra has keyspaces, not databases; ConnectionNode asks for
        // schemas for this type.
        return noStatement();
    }

    showSchemas(): string {
        return 'SELECT keyspace_name AS "schema" FROM system_schema.keyspaces;';
    }

    showTables(database: string): string {
        return `SELECT table_name AS name, comment AS "comment" FROM system_schema.tables WHERE keyspace_name = ${this.literal(database)} ORDER BY table_name;`;
    }

    showViews(database: string): string {
        return `SELECT view_name AS name FROM system_schema.views WHERE keyspace_name = ${this.literal(database)} ORDER BY view_name;`;
    }

    showColumns(database: string, table: string): string {
        // kind is partition_key/clustering/regular/static. ColumnNode treats the
        // first two as the primary key, which is how CQL spells it.
        // CQL refuses constant literals in a projection ("cannot infer type for term"),
        // so comment, nullability and default are filled in by ColumnNode instead.
        return `SELECT column_name AS name, type AS "simpleType", type AS "type", kind AS "key", position AS "maxLength", kind AS extra FROM system_schema.columns WHERE keyspace_name = ${this.literal(database)} AND table_name = ${this.literal(table)};`;
    }

    showUsers(): string {
        return 'SELECT role AS "user" FROM system_auth.roles;';
    }

    createUser(): string {
        return "CREATE ROLE username WITH PASSWORD = 'password' AND LOGIN = true;";
    }

    showTriggers(database: string): string {
        return `SELECT trigger_name AS "TRIGGER_NAME" FROM system_schema.triggers WHERE keyspace_name = ${this.literal(database)};`;
    }

    showProcedures(_database: string): string {
        // CQL has no stored procedures.
        return unsupported("Cassandra", "listing stored procedures");
    }

    showFunctions(database: string): string {
        return `SELECT function_name AS "ROUTINE_NAME" FROM system_schema.functions WHERE keyspace_name = ${this.literal(database)};`;
    }

    pingDataBase(database: string): string {
        if (!database) return noStatement();
        return `USE ${this.identifier(database)}`;
    }

    buildPageSql(database: string, table: string, pageSize: number): string {
        // CQL has LIMIT but no OFFSET; callers that ask for a later page still
        // get the first page (CassandraPageService warns about it).
        return `SELECT * FROM ${this.qualifiedName(database, table)} LIMIT ${pageSize};`;
    }

    countSql(database: string, table: string): string {
        return `SELECT count(*) FROM ${this.qualifiedName(database, table)};`;
    }

    createDatabase(database: string): string {
        return `CREATE KEYSPACE ${this.identifier(database)} WITH replication = {'class': 'SimpleStrategy', 'replication_factor': 1};`;
    }

    truncateDatabase(_database: string): string {
        // There is no statement that truncates every table of a keyspace.
        return unsupported("Cassandra", "truncating every table of a database");
    }

    updateTable(update: UpdateTableParam): string {
        // CQL can rename columns, not tables.
        return unsupported("Cassandra", "altering a table");
    }

    showTableSource(database: string, table: string): string {
        return `SELECT * FROM system_schema.tables WHERE keyspace_name = ${this.literal(database)} AND table_name = ${this.literal(table)};`;
    }

    showViewSource(database: string, table: string): string {
        return `SELECT * FROM system_schema.views WHERE keyspace_name = ${this.literal(database)} AND view_name = ${this.literal(table)};`;
    }

    showProcedureSource(_database: string, _name: string): string {
        return unsupported("Cassandra", "reading a procedure definition");
    }

    showFunctionSource(database: string, name: string): string {
        return `SELECT * FROM system_schema.functions WHERE keyspace_name = ${this.literal(database)} AND function_name = ${this.literal(name)};`;
    }

    showTriggerSource(database: string, name: string): string {
        return `SELECT * FROM system_schema.triggers WHERE keyspace_name = ${this.literal(database)} AND trigger_name = ${this.literal(name)};`;
    }

    addColumn(table: string): string {
        return `ALTER TABLE ${table} ADD [column] [type];`;
    }

    addColumnSql(addColumnParam: AddColumnParam): string {
        return `ALTER TABLE ${addColumnParam.table} ADD ${addColumnParam.columnName} ${addColumnParam.columnType};`;
    }

    updateColumn(table: string, column: string, type: string, comment: string, nullable: string): string {
        // Changing a column type or name in place is not supported by CQL.
        return unsupported("Cassandra", "changing a column");
    }

    updateColumnSql(updateColumnParam: UpdateColumnParam): string {
        return unsupported("Cassandra", "changing a column");
    }

    createIndex(createIndexParam: CreateIndexParam): string {
        // The table designer builds ALTER TABLE ... ADD INDEX, which is not CQL.
        return unsupported("Cassandra", "creating an index");
    }

    dropIndex(table: string, indexName: string): string {
        return unsupported("Cassandra", "dropping an index");
    }

    showIndex(database: string, table: string): string {
        return `SELECT index_name, kind, options FROM system_schema.indexes WHERE keyspace_name = ${this.literal(database)} AND table_name = ${this.literal(table)};`;
    }

    tableTemplate(): string {
        return `CREATE TABLE [name] (
    id uuid,
    [column] text,
    PRIMARY KEY (id)
);`;
    }

    viewTemplate(): string {
        return `CREATE MATERIALIZED VIEW [name] AS
    SELECT [column] FROM [table]
    WHERE [column] IS NOT NULL
    PRIMARY KEY ([column]);`;
    }

    procedureTemplate(): string {
        return unsupported("Cassandra", "a procedure template");
    }

    triggerTemplate(): string {
        return unsupported("Cassandra", "a trigger template");
    }

    functionTemplate(): string {
        return unsupported("Cassandra", "a function template");
    }

    processList(): string {
        return "SELECT address, port, username, driver_name, driver_version FROM system_views.clients;";
    }

    variableList(): string {
        return unsupported("Cassandra", "listing variables");
    }

    statusList(): string {
        return unsupported("Cassandra", "listing status values");
    }

    private qualifiedName(database: string, table: string): string {
        if (!database) return this.identifier(table);
        return `${this.identifier(database)}.${this.identifier(table)}`;
    }

    private identifier(name: string): string {
        const raw = String(name || "");
        // TableNode hands over names it has already quoted (wrap), while the dialect tests
        // pass them raw. Quoting an already quoted name gave """demo"""."""customers""",
        // which CQL reads as a keyspace literally named '"demo"': a plain select on a table
        // came back as "keyspace does not exist".
        if (/^".*"$/.test(raw)) {
            return raw;
        }
        return `"${raw.replace(/"/g, '""')}"`;
    }

    private literal(value: string): string {
        return `'${String(value || "").replace(/'/g, "''")}'`;
    }
}
