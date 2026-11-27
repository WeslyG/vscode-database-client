import * as fs from "fs";
import { EventEmitter } from "events";
import { Node } from "@/model/interface/node";
import { FieldInfo } from "@/common/typeDef";
import { IConnection, Row, queryCallback } from "./connection";
import { loadKingbaseDriver } from "./kingbaseDriverLoader";

interface KingbaseResult {
    rows?: Row[];
    fields?: FieldInfo[];
    command?: string;
    rowCount?: number;
}

type KingbaseQueryResult = KingbaseResult | KingbaseResult[];

interface KingbaseClientLike {
    connect(callback: (err: Error | null) => void): void;
    query(sql: string, callback: (err: Error | null, res: KingbaseQueryResult) => void): unknown;
    query(sql: string, values: unknown, callback: (err: Error | null, res: KingbaseQueryResult) => void): unknown;
    end(callback?: (err?: Error) => void): unknown;
    on(event: string, listener: (...args: unknown[]) => void): unknown;
}

interface KingbaseClientConfig {
    host: string;
    port: number;
    user: string;
    password?: string;
    database?: string;
    connectionTimeoutMillis: number;
    statement_timeout: number;
    ssl?: {
        rejectUnauthorized: boolean;
        ca: Buffer | null;
        cert: Buffer | null;
        key: Buffer | null;
    };
}

export interface KingbaseDriverLike {
    Client: new (config: KingbaseClientConfig) => KingbaseClientLike;
}

export class KingbaseConnection extends IConnection {
    private client: KingbaseClientLike;

    constructor(node: Node, driver: KingbaseDriverLike = loadKingbaseDriver()) {
        super();
        const config: KingbaseClientConfig = {
            host: node.host,
            port: node.port || 54321,
            user: node.user,
            password: node.password,
            database: node.database,
            connectionTimeoutMillis: node.connectTimeout || 5000,
            statement_timeout: node.requestTimeout || 10000,
        };
        if (node.useSSL) {
            config.ssl = {
                rejectUnauthorized: false,
                ca: node.caPath ? fs.readFileSync(node.caPath) : null,
                cert: node.clientCertPath ? fs.readFileSync(node.clientCertPath) : null,
                key: node.clientKeyPath ? fs.readFileSync(node.clientKeyPath) : null,
            };
        }
        this.client = new driver.Client(config);
    }

    isAlive(): boolean {
        const client = this.client as unknown as { _connected?: boolean; _ending?: boolean; _queryable?: boolean };
        if (this.dead) {
            return false;
        }
        if (typeof client._connected === "boolean") {
            return !!client._connected && !client._ending && client._queryable !== false;
        }
        return !client._ending;
    }

    query(sql: string, callback?: queryCallback): EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback): EventEmitter {
        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
            values = undefined;
        }

        const event = new EventEmitter();
        const handler = (err: Error | null, res: KingbaseQueryResult) => {
            if (err) {
                if (callback) {
                    callback(err);
                    if (event.listenerCount("error") > 0) {
                        event.emit("error", err.message);
                    }
                } else {
                    event.emit("error", err.message);
                }
                this.end();
                return;
            }

            if (!callback) {
                const rows = Array.isArray(res) ? [] : (res?.rows || []);
                if (rows.length === 0) {
                    event.emit("end");
                }
                for (let i = 1; i <= rows.length; i++) {
                    event.emit("result", this.convertToDump(rows[i - 1]), rows.length === i);
                }
                return;
            }

            if (res instanceof Array) {
                callback(null, res.map((row) => this.adaptResult(row)), res.map((row) => row.fields || []) as unknown as FieldInfo[]);
            } else {
                callback(null, this.adaptResult(res), res?.fields || []);
            }
        };

        if (typeof values !== "undefined") {
            this.client.query(sql, values, handler);
        } else {
            this.client.query(sql, handler);
        }
        return event;
    }

    adaptResult(res: KingbaseResult) {
        if (!res) {
            return [];
        }
        const command = String(res.command || "").toUpperCase();
        if (command && command !== "SELECT" && command !== "SHOW") {
            return { affectedRows: res.rowCount || 0 };
        }
        return res.rows || [];
    }

    connect(callback: (err: Error | null) => void): void {
        this.client.connect((err) => {
            callback(err);
            if (!err) {
                this.client.on("error", () => this.end());
                this.client.on("end", () => this.end());
            }
        });
    }

    async beginTransaction(callback: (err: Error | null) => void) {
        this.client.query("BEGIN", callback);
    }

    async rollback() {
        await new Promise<void>((resolve, reject) => {
            this.client.query("ROLLBACK", (err) => (err ? reject(err) : resolve()));
        });
    }

    async commit() {
        await new Promise<void>((resolve, reject) => {
            this.client.query("COMMIT", (err) => (err ? reject(err) : resolve()));
        });
    }

    end(): void {
        if (this.dead) {
            return;
        }
        this.dead = true;
        try {
            this.client.end();
        } catch (err) {
            // end() on a client that never connected throws; the connection is dead either way
        }
    }
}
