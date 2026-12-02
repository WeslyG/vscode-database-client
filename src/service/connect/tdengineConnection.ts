import { EventEmitter } from "events";
import { FieldInfo } from "@/common/typeDef";
import { IConnection, Row, queryCallback } from "./connection";
import { answerError } from "./connectSupport";
import { SqlNodeOptions } from "@/model/interface/nodeOptions";

interface TDengineClientLike {
    query?(sql: string, reqId: number): Promise<unknown>;
    exec?(sql: string, reqId: number): Promise<unknown>;
    execute?(sql: string, reqId: number): Promise<unknown>;
    close?(): void;
}

interface TDengineConfig {
    url: string;
    dsn: string;
    host: string;
    port: number;
    user: string;
    username: string;
    password?: string;
    database: string;
    db: string;
    connectTimeout?: number;
    requestTimeout?: number;
    timeout?: number;
}

interface TDengineQueryResult {
    rows: Row[];
    fields: FieldInfo[];
    affectedRows?: number;
    raw?: unknown;
}

/** Structural view of the driver result objects, which have no declarations. */
interface TDengineResultLike {
    next?: unknown;
    getData?: unknown;
    getMeta?: unknown;
    getAffectRows?: unknown;
    rows?: unknown;
    data?: unknown;
    result?: unknown;
    affectedRows?: unknown;
    affected?: unknown;
    rowsAffected?: unknown;
}

interface TDengineWSRowsLike {
    getMeta?(): unknown[];
    next(): Promise<boolean>;
    getData(): unknown;
    close?(): Promise<unknown>;
}

type TDengineClientFactory = (config: TDengineConfig) => TDengineClientLike | Promise<TDengineClientLike>;

function parseNumber(value: unknown, defaultValue: number): number {
    const parsed = parseInt(String(value), 10);
    return Number.isFinite(parsed) ? parsed : defaultValue;
}

function parseBoolean(value: unknown, defaultValue: boolean): boolean {
    if (value == null || value === "") return defaultValue;
    if (typeof value === "boolean") return value;
    return String(value).toLowerCase() === "true";
}

function buildTDengineUrl(node: SqlNodeOptions): string {
    if (node.connectionUrl) return node.connectionUrl;
    const protocol = node.useSSL ? "wss" : "ws";
    return `${protocol}://${node.host}:${node.port}`;
}

function buildTDengineDsn(node: SqlNodeOptions): string {
    if (node.connectionUrl) return node.connectionUrl;
    const protocol = node.useSSL ? "wss" : "ws";
    const user = encodeURIComponent(node.user || "root");
    const password = encodeURIComponent(node.password || "taosdata");
    return `${protocol}://${user}:${password}@${node.host}:${node.port}`;
}

function createDefaultTDengineClient(config: TDengineConfig): TDengineClientLike {
    const tdengine = require("@tdengine/websocket");
    if (!(tdengine.WSConfig instanceof Function) || !(tdengine.sqlConnect instanceof Function)) {
        throw new Error("@tdengine/websocket does not expose WSConfig/sqlConnect.");
    }

    const wsConfig = new tdengine.WSConfig(config.dsn);
    wsConfig.setUser(config.user);
    wsConfig.setPwd(config.password);
    if (config.database) {
        wsConfig.setDb(config.database);
    }
    if (config.requestTimeout) {
        wsConfig.setTimeOut(config.requestTimeout);
    }
    return tdengine.sqlConnect(wsConfig);
}

export function createTDengineConfig(node: SqlNodeOptions): TDengineConfig {
    const normalized = TDengineConnection.normalizeNode(node);
    return {
        url: buildTDengineUrl(normalized),
        dsn: buildTDengineDsn(normalized),
        host: normalized.host,
        port: normalized.port,
        user: normalized.user,
        username: normalized.user,
        password: normalized.password,
        database: normalized.database || "",
        db: normalized.database || "",
        connectTimeout: normalized.connectTimeout,
        requestTimeout: normalized.requestTimeout,
        timeout: normalized.requestTimeout,
    };
}

function fieldsFromMeta(meta: unknown[] | null | undefined): FieldInfo[] {
    if (!Array.isArray(meta)) return [];
    return meta.map((field, index) => {
        const column = field as { name?: string; columnName?: string; colName?: string };
        return {
            name: column?.name || column?.columnName || column?.colName || `column_${index + 1}`,
            nullable: "YES",
        } as unknown as FieldInfo;
    });
}

function fieldsFromRows(rows: Row[]): FieldInfo[] {
    const first = rows && rows[0];
    if (!first) return [];
    return Object.keys(first).map((name) => ({ name, nullable: "YES" } as unknown as FieldInfo));
}

function rowFromArray(values: unknown[], meta: unknown[] | null | undefined): Row {
    const fields = fieldsFromMeta(meta);
    if (fields.length === 0) {
        // without metadata the driver hands back the raw tuple, keep it as-is
        return values as unknown as Row;
    }
    const row: Row = {};
    values.forEach((value, index) => {
        row[fields[index]?.name || `column_${index + 1}`] = value;
    });
    return row;
}

function rowFromData(data: unknown, meta: unknown[] | null | undefined): Row {
    if (Array.isArray(data)) return rowFromArray(data, meta);
    return data as Row;
}

function rowsFromData(data: unknown, meta: unknown[] | null | undefined): Row[] {
    if (!data) return [];
    if (!Array.isArray(data)) return [data as Row];
    if (data.length === 0) return [];
    if (Array.isArray(data[0])) {
        return data.map((row) => rowFromArray(row as unknown[], meta));
    }
    return [rowFromData(data, meta)];
}

async function rowsFromWSRows(wsRows: TDengineWSRowsLike): Promise<TDengineQueryResult> {
    const meta = wsRows?.getMeta instanceof Function ? wsRows.getMeta() : [];
    const rows: Row[] = [];
    try {
        while (await wsRows.next()) {
            rows.push(rowFromData(wsRows.getData(), meta));
        }
    } finally {
        if (wsRows?.close instanceof Function) {
            await wsRows.close();
        }
    }
    return { rows, fields: fieldsFromMeta(meta), raw: wsRows };
}

async function adaptResult(result: unknown): Promise<TDengineQueryResult> {
    const candidate = result as TDengineResultLike;
    if (candidate?.next instanceof Function && candidate?.getData instanceof Function) {
        return rowsFromWSRows(candidate as TDengineWSRowsLike);
    }

    if (candidate?.getData instanceof Function) {
        // getMeta/getData read `this`, so they have to be called on the result object:
        // extracted into a local and called bare, getMeta() threw "Cannot read properties
        // of undefined (reading 'getTDengineMeta')" and every DDL and DML failed
        const meta = candidate.getMeta instanceof Function ? (candidate.getMeta as () => unknown[])() : [];
        const rows = rowsFromData(candidate.getData(), meta);
        const affectedRows = candidate.getAffectRows instanceof Function
            ? (candidate.getAffectRows as () => number)()
            : undefined;
        return { rows, fields: fieldsFromMeta(meta), affectedRows, raw: result };
    }

    if (Array.isArray(result)) {
        return { rows: result, fields: fieldsFromRows(result), raw: result };
    }

    const rows = Array.isArray(candidate?.rows)
        ? candidate.rows
        : (Array.isArray(candidate?.data) ? candidate.data : (Array.isArray(candidate?.result) ? candidate.result : []));
    const affectedRows = (candidate?.affectedRows ?? candidate?.affected ?? candidate?.rowsAffected) as number | undefined;
    return { rows, fields: fieldsFromRows(rows), affectedRows, raw: result };
}

function shouldUseRowsQuery(sql: string): boolean {
    return /^\s*(select|with)\b/i.test(sql);
}

export class TDengineConnection extends IConnection {
    public client!: TDengineClientLike;
    private requestId = 1;

    constructor(private node: SqlNodeOptions, private clientFactory: TDengineClientFactory = createDefaultTDengineClient) {
        super();
    }

    public static normalizeNode(node: SqlNodeOptions): SqlNodeOptions {
        return {
            ...node,
            host: node.host || "127.0.0.1",
            port: parseNumber(node.port, 6041),
            user: node.user || "root",
            password: node.password || "taosdata",
            database: node.database || "",
            useSSL: parseBoolean(node.useSSL, false),
            connectTimeout: parseNumber(node.connectTimeout, 5000),
            requestTimeout: parseNumber(node.requestTimeout, 10000),
        } as SqlNodeOptions;
    }

    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback): void | EventEmitter {
        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
        }

        const event = new EventEmitter();
        this.runQuery(sql).then((result) => {
            if (!callback) {
                if (result.rows.length === 0) {
                    event.emit("end");
                    return;
                }
                result.rows.forEach((row, index) => event.emit("result", this.convertToDump(row), result.rows.length === index + 1));
                return;
            }

            const rows = result.rows.length > 0
                ? result.rows
                : (result.affectedRows != null ? { affectedRows: result.affectedRows } : []);
            callback(null, rows, result.fields);
        }).catch((error) => {
            answerError(event, callback, error);
        });
        return callback ? undefined : event;
    }

    private async ensureClient(): Promise<TDengineClientLike> {
        if (!this.client) {
            this.client = await Promise.resolve(this.clientFactory(createTDengineConfig(this.node)));
        }
        return this.client;
    }

    private async runQuery(sql: string): Promise<TDengineQueryResult> {
        const client = await this.ensureClient();
        const reqId = this.requestId++;

        if (shouldUseRowsQuery(sql) && typeof client.query === "function") {
            return adaptResult(await client.query(sql, reqId));
        }
        if (typeof client.exec === "function") {
            return adaptResult(await client.exec(sql, reqId));
        }
        if (typeof client.query === "function") {
            return adaptResult(await client.query(sql, reqId));
        }
        if (typeof client.execute === "function") {
            return adaptResult(await client.execute(sql, reqId));
        }
        throw new Error("TDengine client does not expose query, exec, or execute.");
    }

    connect(callback: (err: Error | null) => void): void {
        Promise.resolve()
            .then(async () => {
                await this.ensureClient();
                await this.runQuery("SELECT 1");
                this.dead = false;
                this.connected = true;
                callback(null);
            })
            .catch((error) => callback(error instanceof Error ? error : new Error(String(error))));
    }

    beginTransaction(callback: (err: Error | null) => void): void {
        callback(null);
    }

    rollback(): void {
    }

    commit(): void {
    }

    /** SERVER_VERSION() is a one-row answer that needs no table and no privileges. */
    async probe(): Promise<boolean> {
        if (!this.connected) {
            return false;
        }
        await this.runQuery("SELECT SERVER_VERSION()");
        return true;
    }

    end(): void {
        this.dead = true;
        this.connected = false;
        try {
            if (this.client?.close instanceof Function) {
                this.client.close();
            }
        } catch (_error) {
            // closing a socket that is already down must not mask the original failure
        }
    }

}
