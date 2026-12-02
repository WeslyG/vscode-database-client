import EventEmitter = require("events");
import * as http from "http";
import * as https from "https";
import { URL } from "url";
import { NoTransactionConnection, queryCallback } from "./connection";
import { buildTlsOptions } from "./tls";
import { answerError } from "./connectSupport";
import { EtcdNodeOptions } from "@/model/interface/nodeOptions";
import { FieldInfo } from "@/common/typeDef";

/**
 * etcd keeps keys in a flat keyspace and speaks gRPC; the same server exposes a JSON
 * gateway over HTTP, and that is what this connector talks to. There is no SQL here, so the
 * query page understands four verbs - get, put, del, keys - and the tree browses prefixes.
 */

const DEFAULT_PORT = 2379;

/** One key as the gateway returns it: everything is base64. */
interface EtcdKv {
    key: string;
    value: string;
    create_revision?: string;
    mod_revision?: string;
    version?: string;
    lease?: string;
}

interface EtcdResponse {
    header?: { revision?: string };
    kvs?: EtcdKv[];
    count?: string;
    deleted?: string;
    token?: string;
    health?: string;
    [key: string]: unknown;
}

export interface EtcdValue {
    key: string;
    value: string;
    revision?: number;
    createRevision?: number;
    version?: number;
    lease?: number;
}

function parseNumber(value: unknown, fallback: number): number {
    const parsed = parseInt(String(value ?? ""), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** A key or a prefix, both of which the gateway wants base64 encoded. */
export function encodeKey(key: string): string {
    return Buffer.from(key, "utf8").toString("base64");
}

export function decodeKey(encoded: string): string {
    return Buffer.from(encoded || "", "base64").toString("utf8");
}

/**
 * The end of a prefix range: the first key that is not part of it, which etcd computes by
 * incrementing the last byte of the prefix (with carry). Appending a zero byte instead -
 * which looks right - puts the end *before* every key that has anything after the prefix,
 * so the range comes back empty.
 */
export function prefixEnd(prefix: string): string {
    const bytes = Buffer.from(prefix, "utf8");
    for (let index = bytes.length - 1; index >= 0; index--) {
        if (bytes[index] < 0xff) {
            bytes[index] += 1;
            return bytes.subarray(0, index + 1).toString("base64");
        }
    }
    // every byte was 0xff: a single zero byte means "everything from here on"
    return Buffer.from([0]).toString("base64");
}

/** `host:2379`, `http://host:2379`, `https://host:2379` or a comma separated list. */
export function createEtcdEndpoint(node: EtcdNodeOptions): string {
    const explicit = String(node.connectionUrl || "").trim();
    if (explicit) {
        const first = explicit.split(",")[0].trim();
        return first.includes("://") ? first : `http://${first}`;
    }
    const host = String(node.host || "127.0.0.1").split(",")[0].trim();
    const port = parseNumber(node.port, DEFAULT_PORT);
    const scheme = node.useSSL ? "https" : "http";
    // a host typed as "server:2379" already carries the port; appending it again produced
    // "server:2379:2379"
    return `${scheme}://${host.includes(":") ? host : `${host}:${port}`}`;
}

export class EtcdConnection extends NoTransactionConnection {
    private base: string;
    private token: string | null = null;
    private requestTimeout: number;

    constructor(private node: EtcdNodeOptions) {
        super("etcd");
        this.base = createEtcdEndpoint(node);
        this.requestTimeout = parseNumber(node.requestTimeout, 10000);
    }

    /** The endpoint the connector talks to, for the tree label and the log. */
    public get endpoint(): string {
        return this.base;
    }

    connect(callback: (err: Error | null) => void): void {
        this.authenticate()
            .then(() => this.call("GET", "/health"))
            .then((response) => {
                if (String(response.health) !== "true") {
                    throw new Error(`etcd reports itself unhealthy: ${JSON.stringify(response).slice(0, 120)}`);
                }
                this.dead = false;
                this.connected = true;
                callback(null);
            })
            .catch((error: unknown) => {
                this.dead = true;
                this.connected = false;
                callback(error instanceof Error ? error : new Error(String(error)));
            });
    }

    /**
     * The query page has no SQL to run against etcd, so it takes the four verbs that cover
     * what a person actually does here.
     */
    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback): void | EventEmitter {
        const cb = callback || (values instanceof Function ? values as queryCallback : undefined);
        const event = new EventEmitter();
        const [verb, ...rest] = String(sql || "").trim().split(/\s+/);
        const argument = rest.join(" ");
        const run = async (): Promise<{ rows: unknown[]; fields: FieldInfo[] }> => {
            switch ((verb || "").toLowerCase()) {
                case "get": {
                    if (!argument) throw new Error("get needs a key: get /path/to/key");
                    const rows = await this.get(argument);
                    return { rows: rows ? [rows] : [], fields: this.fields() };
                }
                case "keys":
                case "ls": {
                    const keys = await this.list(argument || "/");
                    return { rows: keys.map((key) => ({ key })), fields: [{ name: "key" } as FieldInfo] };
                }
                case "put": {
                    const space = argument.indexOf(" ");
                    if (space <= 0) throw new Error("put needs a key and a value: put /path value");
                    await this.put(argument.slice(0, space), argument.slice(space + 1));
                    return { rows: [{ result: "OK" }], fields: [{ name: "result" } as FieldInfo] };
                }
                case "del":
                case "delete": {
                    if (!argument) throw new Error("del needs a key: del /path/to/key");
                    const deleted = await this.remove(argument);
                    return { rows: [{ deleted }], fields: [{ name: "deleted" } as FieldInfo] };
                }
                default:
                    throw new Error(`etcd does not understand "${verb || sql}". Use get, put, del or keys.`);
            }
        };
        run().then(({ rows, fields }) => {
            if (cb) {
                cb(null, rows, fields);
                return;
            }
            if (!rows.length) {
                event.emit("end");
                return;
            }
            rows.forEach((row, index) => event.emit("result", row, rows.length === index + 1));
        }).catch((error) => answerError(event, cb, error));
        return cb ? undefined : event;
    }

    /** The value stored under one key, or null when it is not there. */
    public async get(key: string): Promise<EtcdValue | null> {
        const response = await this.call("POST", "/v3/kv/range", { key: encodeKey(key) });
        const kv = (response.kvs || [])[0];
        return kv ? this.toValue(kv) : null;
    }

    /** The keys under a prefix, without descending into their values. */
    public async list(prefix: string): Promise<string[]> {
        const normalized = prefix && prefix !== "/" ? prefix.replace(/\/+$/, "") + "/" : "/";
        const response = await this.call("POST", "/v3/kv/range", {
            key: encodeKey(normalized),
            range_end: prefixEnd(normalized),
            keys_only: true,
            limit: "2000",
        });
        return (response.kvs || []).map((kv) => decodeKey(kv.key)).sort();
    }

    public async put(key: string, value: string): Promise<void> {
        await this.call("POST", "/v3/kv/put", { key: encodeKey(key), value: Buffer.from(value, "utf8").toString("base64") });
    }

    public async remove(key: string): Promise<number> {
        const response = await this.call("POST", "/v3/kv/deleterange", { key: encodeKey(key) });
        return Number(response.deleted || 0);
    }

    /** The server version, for the "about" line. */
    public async version(): Promise<{ server?: string; cluster?: string }> {
        const response = await this.call("GET", "/version");
        return { server: String(response.etcdserver || ""), cluster: String(response.etcdcluster || "") };
    }

    /** /health is what the connect path checks; the probe is the same question. */
    async probe(): Promise<boolean> {
        if (!this.connected) {
            return false;
        }
        const response = await this.call("GET", "/health");
        return String(response?.health) === "true";
    }

    end(): void {
        this.dead = true;
        this.connected = false;
        this.token = null;
    }

    private toValue(kv: EtcdKv): EtcdValue {
        return {
            key: decodeKey(kv.key),
            value: Buffer.from(kv.value || "", "base64").toString("utf8"),
            revision: kv.mod_revision ? Number(kv.mod_revision) : undefined,
            createRevision: kv.create_revision ? Number(kv.create_revision) : undefined,
            version: kv.version ? Number(kv.version) : undefined,
            lease: kv.lease && kv.lease !== "0" ? Number(kv.lease) : undefined,
        };
    }

    private fields(): FieldInfo[] {
        return [
            { name: "key" },
            { name: "value" },
            { name: "revision" },
            { name: "createRevision" },
            { name: "version" },
            { name: "lease" },
        ] as FieldInfo[];
    }

    /**
     * etcd's gateway takes a password only through the authenticate call, and the token it
     * returns goes in the Authorization header of every later request.
     */
    private async authenticate(): Promise<void> {
        if (!this.node.user) {
            return;
        }
        const response = await this.call("POST", "/v3/auth/authenticate", {
            name: this.node.user,
            password: this.node.password || "",
        });
        if (!response.token) {
            throw new Error("etcd did not return a token for these credentials.");
        }
        this.token = response.token;
    }

    private call(method: string, path: string, body?: unknown): Promise<EtcdResponse> {
        const url = new URL(path, this.base);
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const transport = url.protocol === "https:" ? https : http;
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (this.token) {
            headers.authorization = this.token;
        }
        if (payload) {
            headers["content-length"] = String(Buffer.byteLength(payload));
        }
        const options: https.RequestOptions = {
            method,
            headers,
            timeout: this.requestTimeout,
        };
        if (url.protocol === "https:" && this.node.useSSL) {
            const tlsOptions = buildTlsOptions(this.node);
            if (tlsOptions) {
                options.ca = tlsOptions.ca;
                options.cert = tlsOptions.cert;
                options.key = tlsOptions.key;
                options.rejectUnauthorized = tlsOptions.rejectUnauthorized;
            }
        }
        return new Promise<EtcdResponse>((resolve, reject) => {
            const request = transport.request(url, options, (response) => {
                const chunks: Buffer[] = [];
                response.on("data", (chunk: Buffer) => chunks.push(chunk));
                response.on("end", () => {
                    const text = Buffer.concat(chunks).toString("utf8");
                    let parsed: EtcdResponse = {};
                    if (text) {
                        try {
                            parsed = JSON.parse(text);
                        } catch (_error) {
                            reject(new Error(`etcd answered ${response.statusCode} with ${text.slice(0, 120)}`));
                            return;
                        }
                    }
                    if (response.statusCode && response.statusCode >= 400) {
                        reject(new Error(String(parsed.error || parsed.message || `etcd answered ${response.statusCode}`)));
                        return;
                    }
                    resolve(parsed);
                });
            });
            request.on("timeout", () => request.destroy(new Error(`etcd did not answer within ${this.requestTimeout} ms.`)));
            request.on("error", (error: Error) => reject(error));
            if (payload) {
                request.write(payload);
            }
            request.end();
        });
    }
}
