import { EventEmitter } from "events";
import * as vscode from "vscode";
import { FieldInfo } from "@/common/typeDef";
import { IConnection, Row, queryCallback, transactionReply } from "./connection";
import { answerError } from "./connectSupport";
import { SqlNodeOptions } from "@/model/interface/nodeOptions";

interface DuckDbConnectionLike {
    all(...args: unknown[]): void;
    run(sql: string, callback: (error: Error | null) => void): void;
    close?(): void;
}

interface DuckDbDatabaseLike {
    connect(): DuckDbConnectionLike;
    close?(): void;
}

type DuckDbFactory = (path: string) => DuckDbDatabaseLike;
type DuckDbModule = { Database: new (path: string) => DuckDbDatabaseLike };

function createDuckDbDatabase(dbPath: string): DuckDbDatabaseLike {
    const duckdb = require("duckdb") as DuckDbModule;
    return new duckdb.Database(dbPath);
}

function fieldsFromRows(rows: Row[]): FieldInfo[] {
    const first = rows && rows[0];
    if (!first) return [];
    return Object.keys(first).map((name) => ({ name, nullable: "YES" } as unknown as FieldInfo));
}

export class DuckDBConnection extends IConnection {
    private db!: DuckDbDatabaseLike;
    private connection!: DuckDbConnectionLike;

    constructor(private node: SqlNodeOptions, private databaseFactory: DuckDbFactory = createDuckDbDatabase) {
        super();
    }

    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
            values = undefined;
        }
        const event = new EventEmitter();
        // Bind values were accepted and dropped before; duckdb's all() takes them as
        // variadic arguments ahead of the callback.
        const params = Array.isArray(values) ? values : [];
        const handler = (error: Error | null, rows: Row[]) => {
            if (error) {
                answerError(event, callback, error);
                return;
            }
            rows = rows || [];
            if (!callback) {
                if (rows.length === 0) {
                    event.emit("end");
                }
                rows.forEach((row, index) => event.emit("result", this.convertToDump(row), rows.length === index + 1));
                return;
            }
            callback(null, rows, fieldsFromRows(rows));
        };
        this.connection.all(sql, ...params, handler);
        return event;
    }

    connect(callback: (err: Error | null) => void): void {
        if (!this.node.dbPath) {
            callback(new Error(vscode.l10n.t("DuckDB db path cannot be null!")));
            return;
        }
        try {
            this.db = this.databaseFactory(this.node.dbPath);
            this.connection = this.db.connect();
            this.connected = true;
            callback(null);
        } catch (error) {
            callback(error instanceof Error ? error : new Error(String(error)));
        }
    }

    beginTransaction(callback: (err: Error | null) => void): void {
        // duckdb keeps the transaction on the connection object, not as a statement
        if (!this.connection) {
            callback(new Error("DuckDB is not connected."));
            return;
        }
        try {
            this.connection.run("BEGIN", callback);
        } catch (error) {
            callback(error instanceof Error ? error : new Error(String(error)));
        }
    }

    rollback(): Promise<void> {
        return transactionReply(done => this.connection.run("ROLLBACK", done));
    }

    commit(): Promise<void> {
        return transactionReply(done => this.connection.run("COMMIT", done));
    }

    /**
     * A local file: there is no server to ask, and the open handle is the connection. The base
     * probe (the flag) is the honest answer, so it is not overridden here.
     */

    end(): void {
        this.connected = false;
        if (this.connection && this.connection.close) this.connection.close();
        if (this.db && this.db.close) this.db.close();
    }

}
