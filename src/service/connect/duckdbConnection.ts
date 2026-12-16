import { EventEmitter } from "events";
import * as vscode from "vscode";
import type {
    DuckDBConnection as NativeConnection, DuckDBInstance, DuckDBValue, DuckDBValueConverter, JS,
} from "@duckdb/node-api";
import { FieldInfo } from "@/common/typeDef";
import { IConnection, queryCallback } from "./connection";
import { answerError } from "./connectSupport";
import { SqlNodeOptions } from "@/model/interface/nodeOptions";

async function createDuckDbDatabase(dbPath: string): Promise<DuckDBInstance> {
    const { DuckDBInstance } = await import("@duckdb/node-api");
    // Share the file instance, never the session. Each handle can be closed independently.
    return dbPath === ":memory:" ? DuckDBInstance.create(dbPath) : DuckDBInstance.fromCache(dbPath);
}

export class DuckDBConnection extends IConnection {
    private db?: DuckDBInstance;
    private connection?: NativeConnection;
    private generation = 0;

    constructor(private node: SqlNodeOptions, private databaseFactory = createDuckDbDatabase) {
        super();
    }

    private async read(sql: string, values: unknown) {
        const connection = this.session();
        const { blobValue, timestampValue, DuckDBTimeValue, JSDuckDBValueConverter, ResultReturnType, StatementType } = await import("@duckdb/node-api");
        const params: DuckDBValue[] | undefined = Array.isArray(values) && values.length
            ? values.map(value => {
                if (value instanceof Uint8Array) return blobValue(value);
                if (value instanceof Date) return timestampValue(BigInt(value.getTime()) * 1000n);
                return value;
            }) : undefined;
        // A batch reports only its final statement type. An earlier statement may have written.
        const batch = sql.includes(";") && (await connection.extractStatements(sql)).count > 1;
        const result = await connection.runAndReadAll(sql, params);
        // Preserve the SQL TIME string, including fractional seconds, instead of bigint microseconds.
        const convert: DuckDBValueConverter<JS> = (value, type, converter) =>
            value instanceof DuckDBTimeValue ? value.toString() : JSDuckDBValueConverter(value, type, converter);
        const rows = result.convertRowObjects(convert);
        // Empty RETURNING results still have columns. DDL also exposes a synthetic
        // Count or Success column but should keep its normal completion message.
        const names = result.returnType === ResultReturnType.QUERY_RESULT
            ? result.deduplicatedColumnNames() : Object.keys(rows[0] ?? {});
        const fields = names.map(name => ({ name, nullable: "YES" } as unknown as FieldInfo));
        return { rows, fields, snapshot: batch || result.statementType !== StatementType.SELECT };
    }

    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
            values = undefined;
        }
        const event = new EventEmitter();
        this.read(sql, values).then(({ rows, fields, snapshot }) => {
            if (callback && snapshot) callback(null, rows, fields, rows.length, true);
            else if (callback) callback(null, rows, fields);
            else if (!rows.length) event.emit("end");
            else rows.forEach((row, index) => event.emit("result", this.convertToDump(row), rows.length === index + 1));
        }, error => answerError(event, callback, error));
        return event;
    }

    connect(callback: (err: Error | null) => void): void {
        this.open().then(() => callback(null), error => callback(error instanceof Error ? error : new Error(String(error))));
    }

    private async open(): Promise<void> {
        if (!this.node.dbPath) throw new Error(vscode.l10n.t("DuckDB db path cannot be null!"));
        if (this.connection) return;
        const generation = ++this.generation;
        const db = await this.databaseFactory(this.node.dbPath);
        try {
            const connection = await db.connect();
            if (generation !== this.generation) {
                connection.closeSync();
                throw new Error("DuckDB is not connected.");
            }
            this.db = db;
            this.connection = connection;
            this.connected = true;
        } catch (error) {
            db.closeSync();
            throw error;
        }
    }

    private session(): NativeConnection {
        if (!this.connection) throw new Error("DuckDB is not connected.");
        return this.connection;
    }

    private async transaction(sql: "BEGIN" | "ROLLBACK" | "COMMIT"): Promise<void> {
        await this.session().run(sql);
    }

    beginTransaction(callback: (err: Error | null) => void): void {
        this.transaction("BEGIN").then(() => callback(null), callback);
    }

    rollback(): Promise<void> {
        return this.transaction("ROLLBACK");
    }

    commit(): Promise<void> {
        return this.transaction("COMMIT");
    }

    // A local file: there is no server to ask. The base probe reads the open handle's flag.
    end(): void {
        this.generation++;
        this.connected = false;
        this.connection?.closeSync();
        this.connection = undefined;
        this.db?.closeSync();
        this.db = undefined;
    }
}
