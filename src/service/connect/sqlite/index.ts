import { DatabaseSync, StatementSync } from "node:sqlite";
import { FieldInfo } from "@/common/typeDef";
import { ResultNew } from "./common";
import { splitStatements } from "@/common/sqlStatements";

/** Values SQLite hands back: numbers stay numbers, blobs become buffers. */
type Row = Record<string, unknown>;

/**
 * A SQLite database opened in this process through the module Node ships.
 *
 * There is no server to talk to: the file is the database and this is the engine, so
 * nothing has to be installed on any platform.
 */
export class SQLite {

    public readonly dbPath: string;
    private db?: DatabaseSync;

    constructor(dbPath: string) {
        this.dbPath = dbPath;
    }

    private open(): DatabaseSync {
        if (!this.db) {
            this.db = new DatabaseSync(this.dbPath, { enableForeignKeyConstraints: true });
        }
        return this.db;
    }

    public async query(sql: string, values?: unknown[], dump = false): Promise<ResultNew | ResultNew[]> {
        const db = this.open();
        // a bind list belongs to one statement, so there is nothing to split
        const statements = values && values.length ? [sql] : splitStatements(sql, "SQLite");
        const results = statements.map((statement) => this.run(db, statement, values, dump));
        if (results.length === 1) {
            return results[0];
        }
        return results.length ? results : [{ sql, fields: [], rows: [] }];
    }

    private run(db: DatabaseSync, sql: string, values: unknown[] | undefined, dump: boolean): ResultNew {
        const statement: StatementSync = db.prepare(sql);
        const columns = statement.columns();
        const params = (values || []) as never[];
        if (columns.length) {
            // In dumps keep signed 64-bit INTEGERs distinct from REALs, even for 1 and 1.0.
            if (dump) statement.setReadBigInts(true);
            const result = statement.all(...params);
            const rows = dump ? result : result.map(toPlainRow);
            return {
                sql,
                // A separate save session can resolve the same unqualified name to
                // main instead of the TEMP or attached table this row came from.
                sessionLocal: columns.some(column => column.database != null && column.database !== "main"),
                fields: columns.map((column) => ({ name: column.name }) as FieldInfo),
                rows,
            };
        }
        const info = statement.run(...params);
        return {
            sql,
            fields: [],
            rows: [],
            affectedRows: Number(info.changes),
            lastInsertRowid: Number(info.lastInsertRowid),
        };
    }

    public begin(): void {
        this.open().exec("BEGIN");
    }

    public commit(): void {
        this.open().exec("COMMIT");
    }

    public rollback(): void {
        this.open().exec("ROLLBACK");
    }

    public close(): void {
        if (this.db) {
            this.db.close();
            this.db = undefined;
        }
    }
}

/**
 * JSON has no bigint and no typed arrays, and the rows travel to the webview as JSON:
 * convert blobs to buffers (which the dump path already knows how to escape) and
 * bigints to numbers.
 */
function toPlainRow(row: Row): Row {
    const plain: Row = {};
    for (const key of Object.keys(row)) {
        const value = row[key];
        if (value instanceof Uint8Array) {
            plain[key] = Buffer.from(value);
        } else if (typeof value === "bigint") {
            plain[key] = Number(value);
        } else {
            plain[key] = value;
        }
    }
    return plain;
}

export default SQLite;
