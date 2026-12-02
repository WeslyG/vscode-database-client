import { FieldInfo } from "@/common/typeDef";
import { EventEmitter } from "events";
import { NoTransactionConnection, Row, queryCallback } from "./connection";
import { answerError } from "./connectSupport";
import { SqlNodeOptions } from "@/model/interface/nodeOptions";

interface ClickHouseConfig {
    url: string;
    username: string;
    password: string;
    database: string;
    request_timeout: number;
    clickhouse_settings: Record<string, unknown>;
}

interface ClickHousePingResult {
    success?: boolean;
    error?: Error;
}

interface ClickHouseClientLike {
    query(options: { query: string; format: string }): Promise<{ json(): Promise<unknown> }>;
    ping(): Promise<ClickHousePingResult>;
    close?(): void;
}

type ClickHouseFactory = (config: ClickHouseConfig) => ClickHouseClientLike;

function createDefaultClickHouseClient(config: ClickHouseConfig): ClickHouseClientLike {
    const { createClient } = require("@clickhouse/client") as { createClient: ClickHouseFactory };
    return createClient(config);
}

function buildUrl(node: SqlNodeOptions): string {
    if (node.connectionUrl) return node.connectionUrl;
    const protocol = node.scheme || (node.useSSL ? "https" : "http");
    const host = node.host || "127.0.0.1";
    const port = node.port || (node.useSSL ? 8443 : 8123);
    return `${protocol}://${host}:${port}`;
}

export function createClickHouseConfig(node: SqlNodeOptions): ClickHouseConfig {
    const config: ClickHouseConfig = {
        url: buildUrl(node),
        username: node.user || "default",
        password: node.password || "",
        database: node.database || "default",
        request_timeout: parseInt(String(node.requestTimeout || 30000)),
        clickhouse_settings: {},
    };
    return config;
}

function fieldsFromRows(rows: Row[]): FieldInfo[] {
    const first = rows && rows[0];
    if (!first) return [];
    return Object.keys(first).map((name) => ({ name, nullable: "YES" } as unknown as FieldInfo));
}

export class ClickHouseConnection extends NoTransactionConnection {
    private client: ClickHouseClientLike;

    constructor(private node: SqlNodeOptions, private clientFactory: ClickHouseFactory = createDefaultClickHouseClient) {
        super("ClickHouse");
        this.client = clientFactory(createClickHouseConfig(node));
    }

    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
        }
        const event = new EventEmitter();
        this.runQuery(sql).then((rows) => {
            if (!callback) {
                if (rows.length === 0) {
                    event.emit("end");
                }
                rows.forEach((row, index) => event.emit("result", this.convertToDump(row), rows.length === index + 1));
                return;
            }
            callback(null, rows, fieldsFromRows(rows));
        }).catch((error) => {
            answerError(event, callback, error);
        });
        return event;
    }

    private async runQuery(sql: string): Promise<Row[]> {
        const result = await this.client.query({
            query: sql,
            format: "JSONEachRow",
        });
        const rows = await result.json();
        return Array.isArray(rows) ? rows : [];
    }

    connect(callback: (err: Error | null) => void): void {
        this.client.ping()
            .then((result) => {
                if (result && result.success === false) {
                    callback(result.error || new Error("ClickHouse ping failed."));
                    return;
                }
                this.connected = true;
                callback(null);
            })
            .catch((error) => callback(error instanceof Error ? error : new Error(String(error))));
    }

    /** The client's own ping: one round-trip, no table touched. */
    async probe(): Promise<boolean> {
        if (!this.connected || !this.client) {
            return false;
        }
        const answer = await this.client.ping();
        return answer?.success !== false;
    }

    end(): void {
        this.connected = false;
        if (this.client && this.client.close) {
            this.client.close();
        }
    }

}
