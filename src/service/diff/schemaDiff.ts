import { DatabaseType } from "@/common/constants";

/**
 * Comparing two schemas: what has to run on the source database to make it look like the target.
 *
 * The comparison used to live inside the webview service, next to the panel wiring and the node
 * tree, so the only way to see what SQL a diff produces was to connect two databases and look at
 * the panel. The SQL is the part that can drop a column, so it is a pure function here and the
 * service only walks the tree.
 *
 * Direction: `from` is the database the statements will run on, `to` is the one it has to match.
 * That is why a changed type takes the type of the `to` column and a table that exists only in
 * `to` is added from its CREATE statement.
 */

export interface SqlDiffItem {
    /** `add` and `remove` are about the source side; `change` is a column whose type differs. */
    type: "add" | "remove" | "change";
    sql: string;
}

export interface DiffColumn {
    label: string;
    /** The declared type, as the dialect reports it. */
    type?: string;
    /** The table the column belongs to; the column knows it, so a table label is not required. */
    table?: string;
}

export interface DiffTable {
    label: string;
    columns: DiffColumn[];
    /** The CREATE statement. Needed only for a table the source side does not have yet. */
    source?: string;
}

export interface DiffOptions {
    dbType: string;
    /**
     * Quotes an identifier the way the dialect wants it. Without it a table called `order` or a
     * column with a space in its name produces SQL that does not parse.
     */
    wrap: (identifier: string) => string;
}

/**
 * What has to run on the source side: tables dropped, tables added, columns added, dropped or
 * changed. Tables and columns are matched by label.
 */
export function diffTables(from: DiffTable[], to: DiffTable[], options: DiffOptions): SqlDiffItem[] {
    const { dbType, wrap } = options;
    const toByLabel = new Map<string, DiffTable>();
    for (const table of to || []) {
        toByLabel.set(table.label, table);
    }

    const sqlList: SqlDiffItem[] = [];
    for (const table of from || []) {
        const target = toByLabel.get(table.label);
        if (target) {
            sqlList.push(...diffColumns(table, target, { dbType, wrap }));
            toByLabel.delete(table.label);
        } else {
            sqlList.push({ type: "remove", sql: `DROP TABLE ${wrap(table.label)};` });
        }
    }

    // whatever is left in the map exists only on the target side
    for (const table of toByLabel.values()) {
        sqlList.push({ type: "add", sql: table.source ?? "" });
    }
    return sqlList;
}

/** The column statements for one table that exists on both sides. */
export function diffColumns(fromTable: DiffTable, toTable: DiffTable, options: DiffOptions): SqlDiffItem[] {
    const { dbType, wrap } = options;
    const toByLabel = new Map<string, DiffColumn>();
    for (const column of toTable.columns || []) {
        toByLabel.set(column.label, column);
    }

    const sqlList: SqlDiffItem[] = [];
    for (const column of fromTable.columns || []) {
        const target = toByLabel.get(column.label);
        const table = wrap(column.table || toTable.label);
        if (!target) {
            // the target side has no such column: it goes away
            sqlList.push({ type: "remove", sql: `ALTER TABLE ${table} DROP COLUMN ${wrap(column.label)};` });
            continue;
        }
        if (target.type !== column.type) {
            sqlList.push({ type: "change", sql: changeColumnSql(dbType, wrap, column, target, table) });
        }
        toByLabel.delete(column.label);
    }

    for (const column of toByLabel.values()) {
        sqlList.push({ type: "add", sql: addColumnSql(dbType, wrap, toTable.label, column) });
    }
    return sqlList;
}

/**
 * How a dialect spells "change the type of a column". Every engine has its own word, and two of
 * them cannot do it at all - they get the MySQL form, which they reject. That is the behaviour
 * today for SQLite and TDengine: the panel shows the statement, the server refuses it, and
 * nothing changes silently.
 */
function changeColumnSql(dbType: string, wrap: (identifier: string) => string, column: DiffColumn, target: DiffColumn, table: string): string {
    const name = wrap(target.label);
    switch (dbType) {
        case DatabaseType.MSSQL:
            // SQL Server takes the new type in place, without a keyword
            return `ALTER TABLE ${table} ALTER COLUMN ${name} ${target.type}`;
        case DatabaseType.PG:
        case DatabaseType.DUCKDB:
            // PostgreSQL and DuckDB require TYPE: "ALTER COLUMN c bigint" is a syntax error there
            return `ALTER TABLE ${table} ALTER COLUMN ${name} TYPE ${target.type}`;
        case DatabaseType.CASSANDRA:
            // CQL: ALTER TABLE t ALTER c TYPE text
            return `ALTER TABLE ${table} ALTER ${name} TYPE ${target.type}`;
        case DatabaseType.ORACLE:
            return `ALTER TABLE ${table} MODIFY (${name} ${target.type})`;
        case DatabaseType.CLICKHOUSE:
            return `ALTER TABLE ${table} MODIFY COLUMN ${name} ${target.type}`;
        default:
            // MySQL changes a column by naming it twice: the old name, then the new definition
            return `ALTER TABLE ${table} CHANGE ${name} ${name} ${target.type} ;`;
    }
}

/**
 * How a dialect spells "add a column". The word COLUMN is optional for some engines and refused by
 * others: Oracle wants the definition in parentheses, CQL and SQL Server have no COLUMN at all.
 */
function addColumnSql(dbType: string, wrap: (identifier: string) => string, tableLabel: string, column: DiffColumn): string {
    const table = wrap(column.table || tableLabel);
    const name = wrap(column.label);
    switch (dbType) {
        case DatabaseType.MSSQL:
        case DatabaseType.CASSANDRA:
            return `ALTER TABLE ${table} ADD ${name} ${column.type};`;
        case DatabaseType.ORACLE:
            return `ALTER TABLE ${table} ADD (${name} ${column.type});`;
        default:
            return `ALTER TABLE ${table} ADD COLUMN ${name} ${column.type};`;
    }
}
