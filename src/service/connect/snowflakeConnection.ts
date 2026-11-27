import { Node } from "@/model/interface/node";
import * as snowflake from "snowflake-sdk";
import { EventEmitter } from "events";
import { IConnection, Row, queryCallback } from "./connection";

type SnowflakeStatement = snowflake.RowStatement | snowflake.FileAndStageBindStatement;

/** The statement methods used to report a DML row count; not every statement has them. */
interface SnowflakeStatementLike {
    getNumRowsAffected?: () => number;
    getNumRows?: () => number;
}

export class SnowflakeConnection extends IConnection {
    private client: snowflake.Connection;
    private connected = false;

    constructor(node: Node) {
        super();
        const normalized = SnowflakeConnection.normalizeNode(node);
        const options: snowflake.ConnectionOptions = {
            account: normalized.account || normalized.host,
            host: node.account && node.host ? node.host : undefined,
            username: normalized.user,
            password: normalized.password,
            database: normalized.database || undefined,
            schema: normalized.schema || "PUBLIC",
            warehouse: normalized.warehouse || undefined,
            role: normalized.role || undefined,
            authenticator: normalized.authenticator || "SNOWFLAKE",
            application: "DB Client",
            clientSessionKeepAlive: true,
            timeout: normalized.requestTimeout || normalized.connectTimeout || 10000,
        };
        this.client = this.createClient(options);
    }

    protected createClient(options: snowflake.ConnectionOptions): snowflake.Connection {
        return snowflake.createConnection(options);
    }

    public static normalizeNode(node: Node): Node {
        return {
            ...node,
            account: node.account || node.host || "",
            port: node.port || 443,
            schema: node.schema || "PUBLIC",
            authenticator: node.authenticator || "SNOWFLAKE",
            useSSL: node.useSSL == null ? true : node.useSSL,
            connectTimeout: node.connectTimeout || 5000,
            requestTimeout: node.requestTimeout || 10000,
        } as Node;
    }

    isAlive(): boolean {
        try {
            return !this.dead && this.connected && this.client.isUp();
        } catch (_error) {
            return false;
        }
    }

    query(sql: string, callback?: queryCallback): EventEmitter | void;
    query(sql: string, values: unknown, callback?: queryCallback): EventEmitter | void;
    query(sql: string, values?: unknown, callback?: queryCallback): EventEmitter | void {
        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
            values = undefined;
        }

        const event = new EventEmitter();
        const options: snowflake.StatementOption = {
            sqlText: sql,
            binds: values as snowflake.Binds | undefined,
            complete: (err, statement, rows) => {
                if (err) {
                    if (callback) {
                        callback(err ?? null);
                    } else {
                        event.emit("error", err.message || err);
                    }
                    return;
                }

                const resultRows = rows || [];
                if (!callback) {
                    if (resultRows.length == 0) {
                        event.emit("end");
                    }
                    for (let i = 1; i <= resultRows.length; i++) {
                        const row = resultRows[i - 1];
                        event.emit("result", this.convertToDump(row), resultRows.length == i);
                    }
                    return;
                }

                callback(null, this.adaptResult(statement, resultRows));
            },
        };

        this.client.execute(options);
        return callback ? undefined : event;
    }

    private adaptResult(statement: SnowflakeStatement, rows: Row[]) {
        if (rows && rows.length > 0) {
            return rows;
        }
        const stmt = statement as SnowflakeStatementLike;
        const affectedRows = stmt.getNumRowsAffected instanceof Function
            ? stmt.getNumRowsAffected()
            : (stmt.getNumRows instanceof Function ? stmt.getNumRows() : 0);
        return { affectedRows };
    }

    connect(callback: (err: Error | null) => void): void {
        this.client.connect((err) => {
            this.connected = !err;
            callback(err ?? null);
        });
    }

    async beginTransaction(callback: (err: Error | null) => void) {
        this.query("BEGIN", callback);
    }

    async rollback() {
        this.query("ROLLBACK", () => undefined);
    }

    async commit() {
        this.query("COMMIT", () => undefined);
    }

    end(): void {
        this.dead = true;
        this.connected = false;
        try {
            this.client.destroy(() => undefined);
        } catch (_error) {
            // destroying a client that already failed is a no-op we do not need to report
        }
    }
}
