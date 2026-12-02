import EventEmitter = require("events");
import { NoTransactionConnection, queryCallback } from "./connection";
import { ZooKeeperNodeOptions } from "@/model/interface/nodeOptions";

const zookeeper = require("node-zookeeper-client");

interface ZooKeeperConfig {
    connectionString: string;
    rootPath: string;
    authScheme: string;
    authValue: string;
    connectTimeout: number;
    requestTimeout: number;
}

interface ZooKeeperClientOptions {
    sessionTimeout: number;
    spinDelay: number;
    retries: number;
}

/**
 * The client object as used here; node-zookeeper-client ships without declarations.
 */
interface ZooKeeperClientLike {
    addAuthInfo(scheme: string, auth: Buffer): void;
    on(event: string, listener: () => void): void;
    once(event: string, listener: () => void): void;
    removeListener(event: string, listener: () => void): void;
    connect(): void;
    close(): void;
    getChildren(path: string, callback: (error: Error | null, children: string[]) => void): void;
    getData(path: string, callback: (error: Error | null, data: Buffer | string) => void): void;
    exists(path: string, callback: (error: Error | null, stat: unknown) => void): void;
}

type ZooKeeperClientFactory = (connectionString: string, options: ZooKeeperClientOptions) => ZooKeeperClientLike;

function parseNumber(value: unknown, defaultValue: number): number {
    const parsed = parseInt(String(value == null || value === "" ? defaultValue : value), 10);
    return Number.isFinite(parsed) ? parsed : defaultValue;
}

export function normalizeZooKeeperPath(path: string): string {
    const normalized = String(path || "/")
        .trim()
        .replace(/\\/g, "/")
        .replace(/\/+/g, "/");
    const withRoot = normalized.startsWith("/") ? normalized : `/${normalized}`;
    return withRoot.length > 1 ? withRoot.replace(/\/+$/, "") : "/";
}

export function joinZooKeeperPath(parentPath: string, childName: string): string {
    const child = String(childName || "").replace(/^\/+|\/+$/g, "");
    if (!child) return normalizeZooKeeperPath(parentPath);
    return normalizeZooKeeperPath(`${normalizeZooKeeperPath(parentPath)}/${child}`);
}

function createConnectionString(node: ZooKeeperNodeOptions, port: number): string {
    const connectionUrl = String(node.connectionUrl || "").trim();
    if (connectionUrl) return connectionUrl;

    const hostSource = String(node.host || "127.0.0.1");
    return hostSource
        .split(",")
        .map((host) => host.trim())
        .filter(Boolean)
        .map((host) => host.includes(":") ? host : `${host}:${port}`)
        .join(",");
}

export function createZooKeeperConfig(node: ZooKeeperNodeOptions): ZooKeeperConfig {
    const port = parseNumber(node.port, 2181);
    const user = node.user || "";
    const password = node.password || "";
    return {
        connectionString: createConnectionString(node, port),
        rootPath: normalizeZooKeeperPath(node.database || "/"),
        authScheme: node.zookeeperAuthScheme || "digest",
        authValue: user || password ? `${user}:${password}` : "",
        connectTimeout: parseNumber(node.connectTimeout, 5000),
        requestTimeout: parseNumber(node.requestTimeout, 10000),
    };
}

export class ZooKeeperConnection extends NoTransactionConnection {
    private readonly config: ZooKeeperConfig;
    private readonly client: ZooKeeperClientLike;

    constructor(
        private node: ZooKeeperNodeOptions,
        private clientFactory: ZooKeeperClientFactory = (connectionString, options) => zookeeper.createClient(connectionString, options)
    ) {
        super("ZooKeeper");
        this.config = createZooKeeperConfig(node);
        this.client = this.clientFactory(this.config.connectionString, {
            sessionTimeout: this.config.connectTimeout,
            spinDelay: 1000,
            retries: 0,
        });
        if (this.config.authValue) {
            this.client.addAuthInfo(this.config.authScheme, Buffer.from(this.config.authValue));
        }
        this.client.on("disconnected", () => {
            this.connected = false;
        });
        this.client.on("expired", () => {
            this.connected = false;
        });
    }

    query(_sql: string, callback?: queryCallback): void | EventEmitter;
    query(_sql: string, _values: unknown, callback?: queryCallback): void | EventEmitter;
    query(_sql: string, values?: unknown, callback?: queryCallback): void | EventEmitter {
        const cb = callback || (values instanceof Function ? values as queryCallback : null);
        if (cb) cb(new Error("ZooKeeper connection does not support SQL query."));
    }

    connect(callback: (err: Error | null) => void): void {
        let completed = false;
        let timer: NodeJS.Timeout;

        const finish = (error?: Error) => {
            if (completed) return;
            completed = true;
            clearTimeout(timer);
            this.client.removeListener("connected", onConnected);
            this.client.removeListener("connectedReadOnly", onConnected);
            this.client.removeListener("authenticationFailed", onAuthFailed);
            this.client.removeListener("expired", onExpired);
            if (error) {
                this.connected = false;
                callback(error);
                return;
            }
            this.connected = true;
            callback(null);
        };

        const onConnected = () => finish();
        const onAuthFailed = () => finish(new Error("ZooKeeper authentication failed."));
        const onExpired = () => finish(new Error("ZooKeeper session expired."));

        timer = setTimeout(() => {
            try {
                this.client.close();
            } catch (_error) {
                // the client never connected; the timeout error below is the one worth reporting
            }
            finish(new Error(`ZooKeeper connect timeout after ${this.config.connectTimeout} ms.`));
        }, this.config.connectTimeout);

        this.client.once("connected", onConnected);
        this.client.once("connectedReadOnly", onConnected);
        this.client.once("authenticationFailed", onAuthFailed);
        this.client.once("expired", onExpired);
        this.client.connect();
    }

    end(): void {
        this.connected = false;
        if (this.client) this.client.close();
    }

    isAlive(): boolean {
        return this.connected;
    }

    /** The root znode exists on every server; asking for it proves the session. */
    async probe(): Promise<boolean> {
        if (!this.connected) {
            return false;
        }
        return new Promise<boolean>((resolve) => {
            this.client.exists("/", (error) => resolve(!error));
        });
    }

    getRootPath(): string {
        return this.config.rootPath;
    }

    listChildren(path: string): Promise<string[]> {
        return this.withRequestTimeout<string[]>((resolve, reject) => {
            this.client.getChildren(normalizeZooKeeperPath(path), (error, children) => {
                if (error) {
                    reject(error);
                    return;
                }
                resolve(children || []);
            });
        });
    }

    getData(path: string): Promise<Buffer> {
        return this.withRequestTimeout<Buffer>((resolve, reject) => {
            this.client.getData(normalizeZooKeeperPath(path), (error, data) => {
                if (error) {
                    reject(error);
                    return;
                }
                resolve(Buffer.isBuffer(data) ? data : Buffer.from(data || ""));
            });
        });
    }

    getStat(path: string): Promise<unknown> {
        return this.withRequestTimeout<unknown>((resolve, reject) => {
            this.client.exists(normalizeZooKeeperPath(path), (error, stat) => {
                if (error) {
                    reject(error);
                    return;
                }
                resolve(stat);
            });
        });
    }

    private withRequestTimeout<T>(runner: (resolve: (value: T) => void, reject: (error: unknown) => void) => void): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            let completed = false;
            const timer = setTimeout(() => {
                if (completed) return;
                completed = true;
                reject(new Error(`ZooKeeper request timeout after ${this.config.requestTimeout} ms.`));
            }, this.config.requestTimeout);

            const done = (value: T) => {
                if (completed) return;
                completed = true;
                clearTimeout(timer);
                resolve(value);
            };
            const fail = (error: unknown) => {
                if (completed) return;
                completed = true;
                clearTimeout(timer);
                reject(error);
            };

            try {
                runner(done, fail);
            } catch (error) {
                fail(error);
            }
        });
    }
}
