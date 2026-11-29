import { Node } from "@/model/interface/node";
import { EventEmitter } from "events";
import { IConnection, queryCallback } from "./connection";
import { adaptOracleResult, OracleExecuteResult } from "./oracleResultAdapter";

interface OracleConnectionLike {
    callTimeout?: number;
    execute(sql: string, binds: unknown, options: { outFormat: unknown; autoCommit: boolean }): Promise<OracleExecuteResult>;
    rollback(): Promise<unknown>;
    commit(): Promise<unknown>;
    close(): Promise<unknown>;
}

interface OracleConnectionConfig {
    user: string;
    password?: string;
    connectString: string;
    connectTimeout?: number;
    transportConnectTimeout?: number;
}

type OracleDbModule = {
    OUT_FORMAT_OBJECT: unknown;
    getConnection(config: OracleConnectionConfig): Promise<OracleConnectionLike>;
};

function loadOracleDb(): OracleDbModule {
    return require("oracledb") as OracleDbModule;
}

export class OracleConnection extends IConnection {
    private connection: OracleConnectionLike | null = null;
    private inTransaction = false;
    private readonly connectionConfig: OracleConnectionConfig;
    private readonly requestTimeout: number;
    private oracleDb!: OracleDbModule;

    constructor(node: Node, private readonly oracleDbLoader: () => OracleDbModule = loadOracleDb) {
        super();
        const port = node.port || 1521;
        const serviceName = node.database || "";
        const connectString = serviceName ? `${node.host}:${port}/${serviceName}` : `${node.host}:${port}`;

        this.requestTimeout = node.requestTimeout || 10000;
        this.connectionConfig = {
            user: node.user,
            password: node.password,
            connectString,
        };

        if (node.connectTimeout) {
            const timeoutSeconds = Math.max(1, Math.ceil(Number(node.connectTimeout) / 1000));
            this.connectionConfig.connectTimeout = timeoutSeconds;
            this.connectionConfig.transportConnectTimeout = timeoutSeconds;
        }
    }

    isAlive(): boolean {
        return !this.dead && !!this.connection;
    }

    connect(callback: (err: Error | null) => void): void {
        const oracledb = this.getOracleDb();
        oracledb.getConnection(this.connectionConfig)
            .then((connection) => {
                this.connection = connection;
                if (this.requestTimeout) {
                    this.connection.callTimeout = this.requestTimeout;
                }
                callback(null);
            })
            .catch((err) => {
                this.dead = true;
                callback(err instanceof Error ? err : new Error(String(err)));
            });
    }

    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
            values = {};
        }

        const event = new EventEmitter();
        const binds = values && !(values instanceof Function) ? values : {};

        if (!this.connection) {
            const err = new Error("Oracle connection is not initialized");
            if (callback) {
                callback(err);
                return;
            }
            process.nextTick(() => event.emit("error", err.message));
            return event;
        }

        const oracledb = this.getOracleDb();
        this.connection.execute(sql, binds, {
            outFormat: oracledb.OUT_FORMAT_OBJECT,
            autoCommit: !this.inTransaction,
        }).then((result) => {
            const adapted = adaptOracleResult(result);

            if (!callback) {
                const rows = Array.isArray(adapted.results) ? adapted.results : [];
                if (rows.length == 0) {
                    event.emit("end");
                    return;
                }
                rows.forEach((row, index) => {
                    event.emit("result", this.convertToDump(row), rows.length == index + 1);
                });
                return;
            }

            callback(null, adapted.results, adapted.fields);
        }).catch((err) => {
            const error = err instanceof Error ? err : new Error(String(err));
            if (this.isFatalError(error)) {
                this.dead = true;
            }
            if (callback) {
                callback(error);
                return;
            }
            event.emit("error", error.message || error);
        });

        return event;
    }

    beginTransaction(callback: (err: Error | null) => void): void {
        this.inTransaction = true;
        callback(null);
    }

    rollback(): void {
        if (!this.connection) {
            this.inTransaction = false;
            return;
        }
        this.connection.rollback()
            .catch(() => {
                this.dead = true;
            })
            .finally(() => {
                this.inTransaction = false;
            });
    }

    commit(): void {
        if (!this.connection) {
            this.inTransaction = false;
            return;
        }
        this.connection.commit()
            .catch(() => {
                this.dead = true;
            })
            .finally(() => {
                this.inTransaction = false;
            });
    }

    end(): void {
        this.dead = true;
        if (!this.connection) {
            return;
        }
        this.connection.close().catch(() => undefined);
        this.connection = null;
    }

    private isFatalError(err: unknown): boolean {
        const errorNum = (err as { errorNum?: number })?.errorNum;
        return errorNum == 28 || errorNum == 3113 || errorNum == 3114 || errorNum == 3135 || errorNum == 1012;
    }

    private getOracleDb(): OracleDbModule {
        if (!this.oracleDb) {
            this.oracleDb = this.oracleDbLoader();
        }
        return this.oracleDb;
    }
}
