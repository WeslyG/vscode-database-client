import { ArrayOrObject, auth, Client, ClientOptions, types } from "cassandra-driver";
import { EventEmitter } from "events";
import { FieldInfo } from "@/common/typeDef";
import { IConnection, queryCallback } from "./connection";
import { splitStatements } from "@/common/sqlStatements";
import { buildTlsOptions } from "./tls";
import { answerError } from "./connectSupport";
import { CassandraNodeOptions } from "@/model/interface/nodeOptions";

type CassandraClientFactory = (options: ClientOptions) => Client;

const DEFAULT_PORT = 9042;
const DEFAULT_LOCAL_DATA_CENTER = "datacenter1";

function createDefaultClient(options: ClientOptions): Client {
    return new Client(options);
}

function parseContactPoints(host: string): string[] {
    const points = String(host || "")
        .split(/[,;\s]+/)
        .map((point) => point.trim())
        .filter((point) => point.length > 0);
    return points.length > 0 ? points : ["127.0.0.1"];
}

function parseNumber(value: number | string | undefined, fallback: number): number {
    const parsed = parseInt(String(value), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}


export function createCassandraClientOptions(node: CassandraNodeOptions): ClientOptions {
    const options: ClientOptions = {
        contactPoints: parseContactPoints(node.host),
        localDataCenter: node.localDataCenter || DEFAULT_LOCAL_DATA_CENTER,
        protocolOptions: { port: parseNumber(node.port, DEFAULT_PORT) },
        socketOptions: { connectTimeout: parseNumber(node.connectTimeout, 5000) },
    };
    if (node.database) {
        options.keyspace = node.database;
    }
    if (node.user) {
        options.authProvider = new auth.PlainTextAuthProvider(node.user, node.password || "");
    }
    if (node.useSSL) {
        options.sslOptions = buildTlsOptions(node);
    }
    return options;
}

function normalizeValue(value: unknown): unknown {
    if (value === null || value === undefined) return value;
    if (Buffer.isBuffer(value)) return value.toString("hex");
    if (value instanceof Date) return value;
    if (Array.isArray(value)) return value.map(normalizeValue);
    if (value instanceof Set) return Array.from(value, normalizeValue);
    if (value instanceof Map) {
        const mapped: Record<string, unknown> = {};
        value.forEach((entryValue, entryKey) => {
            mapped[String(entryKey)] = normalizeValue(entryValue);
        });
        return mapped;
    }
    if (typeof value === "object") {
        // Driver values (Long, Uuid, BigDecimal, LocalDate, Duration, ...) are
        // objects whose text form is the value a user expects to see.
        const constructor = (value as { constructor?: { name?: string } }).constructor;
        if (constructor && constructor !== Object) {
            const toString = (value as { toString?: () => string }).toString;
            if (typeof toString === "function") return toString.call(value);
        }
        return normalizeRow(value as Record<string, unknown>);
    }
    return value;
}

function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
    const plain: Record<string, unknown> = {};
    for (const key of Object.keys(row)) {
        plain[key] = normalizeValue(row[key]);
    }
    return plain;
}

export class CassandraConnection extends IConnection {
    public client: Client | null = null;
    private requestTimeout: number;

    constructor(private node: CassandraNodeOptions, private clientFactory: CassandraClientFactory = createDefaultClient) {
        super();
        this.requestTimeout = parseNumber(node.requestTimeout, 10000);
    }

    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback): void | EventEmitter {
        if (!callback && typeof values === "function") {
            callback = values as queryCallback;
            values = undefined;
        }

        const event = new EventEmitter();
        const params: unknown[] | null = Array.isArray(values) && values.length > 0 ? values : null;
        // the driver executes exactly one statement per call, so a script is cut first;
        // a bind list belongs to a single statement and is never split
        const statements = params ? [sql] : splitStatements(sql, this.node.dbType || "Cassandra");
        if (statements.length > 1) {
            this.runScript(statements, callback, event);
            return callback ? undefined : event;
        }
        if (statements.length === 0) {
            const empty = new Error("Nothing to execute.");
            if (callback) {
                callback(empty);
                return undefined;
            }
            event.emit("end");
            return event;
        }
        sql = statements[0];
        const handler = (err: Error | null, result?: types.ResultSet) => {
            if (err) {
                answerError(event, callback, err);
                return;
            }
            const rows = (result?.rows || []).map((row) => normalizeRow(row as unknown as Record<string, unknown>));
            const fields = (result?.columns || []).map((column) => ({ name: column.name, type: column.type?.code })) as unknown as FieldInfo[];
            if (!callback) {
                if (rows.length === 0) {
                    event.emit("end");
                    return;
                }
                rows.forEach((row, index) => event.emit("result", this.convertToDump(row), rows.length === index + 1));
                return;
            }
            callback(null, rows, fields);
        };

        const client = this.client;
        if (!client) {
            handler(new Error("Cassandra connection is not open."));
            return callback ? undefined : event;
        }

        const options = { readTimeout: this.requestTimeout, prepare: params != null };
        client.execute(sql, params as unknown as ArrayOrObject, options, handler);
        return callback ? undefined : event;
    }

    /** Runs statements in order and reports the last result set, like a script runner. */
    /**
     * The driver knows which hosts are connected; no socket is opened to ask. A cluster with
     * no connected host cannot answer anything.
     */
    isAlive(): boolean {
        if (!super.isAlive()) {
            return false;
        }
        const state = (this.client as unknown as { getState?: () => { getConnectedHosts?: () => unknown[] } })?.getState?.();
        const hosts = state?.getConnectedHosts?.();
        return hosts ? hosts.length > 0 : true;
    }

    /** A system table read is the cheapest round-trip that proves the session works. */
    async probe(): Promise<boolean> {
        if (!this.connected) {
            return false;
        }
        const client = this.client as unknown as { execute?: (sql: string) => Promise<unknown> };
        if (typeof client.execute !== "function") {
            return this.isAlive();
        }
        await client.execute("SELECT release_version FROM system.local");
        return true;
    }

    private runScript(statements: string[], callback: queryCallback | undefined, event: EventEmitter): void {
        const client = this.client;
        if (!client) {
            answerError(event, callback, new Error("Cassandra connection is not open."));
            return;
        }
        let index = 0;
        let last: { rows: Record<string, unknown>[]; fields: FieldInfo[] } = { rows: [], fields: [] };
        const next = () => {
            if (index >= statements.length) {
                if (callback) {
                    callback(null, last.rows, last.fields);
                } else {
                    event.emit("end");
                }
                return;
            }
            const statement = statements[index++];
            client.execute(statement, [], { readTimeout: this.requestTimeout, prepare: false }, (err, result) => {
                if (err) {
                    answerError(event, callback, err);
                    return;
                }
                last = {
                    rows: (result?.rows || []).map((row) => normalizeRow(row as unknown as Record<string, unknown>)),
                    fields: (result?.columns || []).map((column) => ({ name: column.name, type: column.type?.code })) as unknown as FieldInfo[],
                };
                next();
            });
        };
        next();
    }

    connect(callback: (err: Error | null) => void): void {
        try {
            this.client = this.clientFactory(createCassandraClientOptions(this.node));
        } catch (error) {
            this.dead = true;
            callback(error instanceof Error ? error : new Error(String(error)));
            return;
        }
        this.client.on("error", () => {
            this.dead = true;
            this.connected = false;
        });
        this.client.connect((err) => {
            if (err) {
                this.dead = true;
                this.connected = false;
                callback(err);
                return;
            }
            this.dead = false;
            this.connected = true;
            callback(null);
        });
    }

    beginTransaction(callback: (err: Error | null) => void): void {
        // Cassandra has no multi-statement transactions; batches are not a
        // replacement, so callers get a successful no-op and individual
        // statements stay independent.
        callback(null);
    }

    rollback(): void {
        // no-op, see beginTransaction
    }

    commit(): void {
        // no-op, see beginTransaction
    }

    end(): void {
        this.dead = true;
        this.connected = false;
        const client = this.client;
        this.client = null;
        if (client) {
            client.shutdown().catch(() => {
                // the connection is already unusable, nothing to report
            });
        }
    }

}
