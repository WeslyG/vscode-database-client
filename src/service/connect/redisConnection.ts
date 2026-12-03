import { NoTransactionConnection, queryCallback } from "./connection";
import Redis, { Cluster } from "ioredis";
import type { RedisOptions } from "ioredis";
import { Console } from "../../common/Console";
import { buildTlsOptions } from "./tls";
import { answerError } from "./connectSupport";
import { RedisNodeOptions } from "@/model/interface/nodeOptions";

/**
 * The part of ioredis this connector uses for arbitrary commands: `call` takes the
 * command name and then one argument per parameter.
 */
interface RedisCommandSender {
    call(command: string, ...args: string[]): Promise<unknown>;
}

export class RedisConnection extends NoTransactionConnection {
    private client: Redis | Cluster;
    private readonly cluster: boolean;
    private readonly sentinel: boolean;

    constructor(node: RedisNodeOptions) {
        super("Redis")
        // a self-signed certificate is the common case, so verification is a choice;
        // with it on, a certificate that does not match caPath is refused
        const tls = buildTlsOptions(node, { minVersion: "TLSv1" })
        const options = {
            // Redis 6 and later authenticate as an ACL user: with only a password the
            // server answers as "default", so a user restricted to reads was able to write
            username: node.user || undefined,
            password: node.password,
            connectTimeout: node.connectTimeout || 5000,
            family: 4,
            tls,
        } as RedisOptions

        const mode = (node.redisMode || "single").toLowerCase()
        this.cluster = mode === "cluster"
        this.sentinel = mode === "sentinel"

        if (this.cluster) {
            // every seed is tried, and the client follows MOVED redirects from then on
            const seeds = RedisConnection.parseNodes(node.host, node.port)
            this.client = new Cluster(seeds, {
                redisOptions: { ...options, db: undefined },
                scaleReads: "master",
            })
        } else if (this.sentinel) {
            // the sentinels are asked for the address of the master by name; the client
            // reconnects to the promoted replica when the master changes
            const sentinels = RedisConnection.parseNodes(node.sentinels || node.host, node.port)
            this.client = new Redis({
                ...options,
                sentinels,
                name: node.sentinelMaster || "mymaster",
                db: node.database == null ? undefined : Number(node.database),
                sentinelPassword: node.password,
            })
        } else {
            this.client = new Redis({
                ...options,
                port: node.port,
                host: node.host,
                db: node.database == null ? undefined : Number(node.database),
            })
        }
        // ioredis prints "Unhandled error event" for every failed handshake - a rejected
        // self-signed certificate filled the console with the same stack. The connect
        // callback already reports the failure, so the listener only keeps the noise out.
        this.client.on("error", (err: Error) => Console.error(`redis: ${err.message}`))
    }

    /**
     * "10.0.0.1:6379,10.0.0.2" or "10.0.0.1,10.0.0.2" with a shared port.
     */
    public static parseNodes(host: string, port?: number | string): Array<{ host: string; port: number }> {
        const fallback = Number(port) || 6379
        const parts = String(host || "")
            .split(/[,;\s]+/)
            .map((part) => part.trim())
            .filter((part) => part.length > 0)
        const nodes = parts.map((part) => {
            const [name, explicitPort] = part.split(":")
            return { host: name, port: Number(explicitPort) || fallback }
        })
        return nodes.length ? nodes : [{ host: "127.0.0.1", port: fallback }]
    }

    public get isCluster(): boolean {
        return this.cluster
    }

    public get isSentinel(): boolean {
        return this.sentinel
    }

    /**
     * Every master's share of the keyspace.
     *
     * A cluster has no single keyspace: each master owns a range of slots, and SCAN on one
     * node answers only for that node. Listing keys therefore walks the masters.
     */
    public async scanKeys(pattern: string, count: number): Promise<string[]> {
        if (!this.cluster) {
            const client = this.client as Redis
            // the cursor is where the previous page stopped: scanning from "0" every time
            // returned the same first page, so a second page repeated the first
            const [next, batch] = await client.scan(this.lastCursor, "MATCH", pattern, "COUNT", count)
            this.lastCursor = next
            return batch
        }
        const keys: string[] = []
        const masters = (this.client as Cluster).nodes("master")
        for (const node of masters) {
            const nodeKey = `${node.options.host}:${node.options.port}`
            // every master walks its own keyspace, so every master needs its own cursor
            let cursor = this.clusterCursors.get(nodeKey) || "0"
            do {
                const [next, batch] = await node.scan(cursor, "MATCH", pattern, "COUNT", count)
                cursor = next
                keys.push(...batch)
            } while (cursor !== "0" && keys.length < count)
            this.clusterCursors.set(nodeKey, cursor)
            if (keys.length >= count) {
                break
            }
        }
        return keys
    }

    /**
     * ioredis tracks its own socket: "ready" means connected and authenticated, "reconnecting"
     * or "end" means the server is gone. The flag alone stayed true through a dropped socket.
     */
    isAlive(): boolean {
        if (!super.isAlive()) {
            return false;
        }
        const status = (this.client as unknown as { status?: string })?.status;
        return status === undefined ? true : status === "ready";
    }

    /** PING is the one command every Redis server answers. */
    async probe(): Promise<boolean> {
        if (!this.connected) {
            return false;
        }
        const answer = await this.client.ping();
        return String(answer).toUpperCase() === "PONG";
    }

    private lastCursor: string = "0"
    private clusterCursors: Map<string, string> = new Map()

    public get cursor(): string {
        return this.lastCursor
    }

    /**
     * Whether the walk has more keys to give. A cluster is done only when every master's
     * cursor is back to "0"; the tree asks this to decide whether to show "load more".
     */
    public get hasMore(): boolean {
        if (!this.cluster) {
            return this.lastCursor !== "0"
        }
        for (const cursor of this.clusterCursors.values()) {
            if (cursor !== "0") {
                return true
            }
        }
        return false
    }

    /** Start a fresh walk: a new pattern, or a refresh of the list. */
    public resetCursor(): void {
        this.lastCursor = "0"
        this.clusterCursors.clear()
    }

    /**
     * SELECT is a single-node command; a cluster only has database 0.
     */
    public async selectDatabase(database?: string | number): Promise<void> {
        if (this.cluster) {
            return
        }
        const db = Number(database)
        if (!Number.isNaN(db)) {
            await (this.client as Redis).select(db)
        }
    }

    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: unknown, callback?: queryCallback): void;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        if (!callback && typeof values === "function") {
            callback = values as queryCallback;
        }
        const param = sql.trim().replace(/\s+/g, " ").split(" ")
        const command = param.shift() ?? ""
        const sender = this.client as unknown as RedisCommandSender
        // ioredis takes the arguments spread, not as an array: passing an array sent
        // one stringified argument per command, so SET key value reached the server
        // as SET key value "" and failed with a syntax error.
        sender.call(command, ...param).then(
            (result) => callback?.(null, RedisConnection.asRows(result)),
            (error: Error) => {
                answerError(undefined, callback, error, (failure) => {
                    Console.error(`Redis command failed: ${command} ${failure.message}`);
                });
            }
        )
    }
    run(callback: (client: Redis | Cluster) => void) {

        callback(this.client)
    }

    connect(callback: (err: Error | null) => void): void {
        Console.debug('start connect redis')
        let timeout = true;
        // ioredis retries with a backoff, so a rejected certificate does not reject ping():
        // the driver reports it as an error event and keeps trying. Without keeping that
        // error the user waited five seconds and was told "time out" instead of what was
        // actually wrong with the certificate.
        let lastError: Error | null = null;
        this.client.on("error", (err: Error) => { lastError = err; });
        setTimeout(() => {
            if (timeout) {
                timeout = false;
                callback(lastError || new Error("Connect to redis server time out."))
            }
        }, 5000);
        // ioredis 6 dropped the callback form: ping() is a promise now
        this.client.ping().then(
            () => {
                if (timeout) {
                    this.connected = true;
                    timeout = false;
                    callback(null)
                }
            },
            (err: Error) => {
                if (timeout) {
                    timeout = false;
                    callback(err)
                }
            }
        )
    }
    /**
     * The result grid draws rows of named cells, while Redis answers with whatever the
     * command returns: a scalar (GET), an object (HGETALL) or a list (KEYS, LRANGE).
     */
    private static asRows(result: unknown): Array<Record<string, unknown>> {
        if (Array.isArray(result)) {
            return result.map((item) => (item && typeof item === "object" && !Array.isArray(item)
                ? item as Record<string, unknown>
                : { value: item }));
        }
        if (result && typeof result === "object") {
            return [result as Record<string, unknown>];
        }
        return [{ value: result }];
    }

    end(): void {
        // the driver holds the socket open, so a closed connection has to say so
        this.connected = false;
        this.client?.quit().catch(() => {
            // already gone; nothing to report
        });
    }

}
