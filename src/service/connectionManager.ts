import * as path from "path";
import * as vscode from "vscode";
import { Global } from "../common/global";
import { Node } from "../model/interface/node";
import { QueryUnit } from "./queryUnit";
import { SSHConfig } from "../model/interface/sshConfig";
import { DatabaseCache } from "./common/databaseCache";
import { NodeUtil } from "../model/nodeUtil";
import { SSHTunnelService } from "./tunnel/sshTunnelService";
import { DbTreeDataProvider } from "../provider/treeDataProvider";
import { IConnection } from "./connect/connection";
import { Console } from "@/common/Console";
import { createConnection } from "./databaseTypes";
import { withTimeout } from "./connect/connectSupport";
import {
    AttemptLimiter,
    AvailabilityRegistry,
    attemptTimeout,
    messageOf,
    withRetries,
} from "./connect/availability";

interface ConnectionWrapper {
    connection: IConnection;
    ssh: SSHConfig;
    schema?: string
}

interface GetRequest {
    retryCount?: number;
    sessionId?: string;
    /**
     * The user asked for this connection - a click, a query, a status page. Only a forced
     * call retries and only a forced call ignores the cooldown that follows a failure.
     */
    force?: boolean;
}

export class ConnectionManager {

    public static activeNode: Node;
    private static alivedConnection: { [key: string]: ConnectionWrapper | null } = {};
    private static tunnelService = new SSHTunnelService();
    /** The attempt in flight per connection, so ten callers share one socket. */
    private static pending: Map<string, Promise<IConnection>> = new Map();

    public static tryGetConnection(): Node {

        return this.getByActiveFile() || this.activeNode;
    }

    public static getActiveConnectByKey(key: string): ConnectionWrapper {
        // null marks a connection that was already ended; tunnel callers only use live keys.
        return this.alivedConnection[key] as ConnectionWrapper
    }

    /**
     * The connection if it is already open, without opening one.
     *
     * The list asks this to draw a row: a socket that died since the last refresh is the
     * difference between a row that looks fine and one that is red because it is dead.
     */
    public static peek(key: string): IConnection | undefined {
        const wrapper = this.alivedConnection[key] as ConnectionWrapper | null | undefined;
        return wrapper ? wrapper.connection : undefined;
    }

    /**
     * Does the server behind this connection still answer?
     *
     * A flag is not evidence: measured on a paused MongoDB, `isAlive()` said true for the
     * whole 15.5 s it took the driver to notice, and 13 of 17 connectors only have that flag.
     * This asks the driver for a real answer, bounded so a silent server cannot hold the
     * caller, and caches it - the panel repaints every 15 s and a probe must not turn into a
     * request per repaint.
     *
     * Returns undefined when nothing is open: "no connection" is not "dead connection", and a
     * row that was never opened must not turn red on its own.
     */
    public static async probe(key: string, options: { maxAgeMs?: number; timeoutMs?: number } = {}): Promise<boolean | undefined> {
        const connection = this.peek(key);
        if (!connection) {
            return undefined;
        }
        const maxAgeMs = options.maxAgeMs ?? 15000;
        const timeoutMs = options.timeoutMs ?? 3000;
        const cached = this.probes.get(key);
        if (cached && Date.now() - cached.at < maxAgeMs) {
            return cached.alive;
        }
        const inFlight = this.probesInFlight.get(key);
        if (inFlight) {
            return inFlight;
        }
        const probe = (async () => {
            let alive = false;
            try {
                alive = await withTimeout(Promise.resolve(connection.probe()), timeoutMs,
                    `the server did not answer a health check within ${Math.round(timeoutMs / 1000)} s`);
            } catch (error) {
                Console.debug(`probe ${key} failed: ${messageOf(error)}`);
                alive = false;
            }
            // a connection closed while the probe ran is not evidence of anything
            const stillThere = this.peek(key) === connection;
            if (stillThere) {
                this.probes.set(key, { alive, at: Date.now() });
            }
            return alive;
        })().finally(() => {
            this.probesInFlight.delete(key);
        });
        this.probesInFlight.set(key, probe);
        return probe;
    }

    public static removeConnection(uid: string) {

        try {
            const lcp = this.activeNode;
            if (lcp?.getConnectId() == uid) {
                // The static property is removed, not merely cleared; the declared type stays non-optional for callers.
                delete (ConnectionManager as { activeNode?: Node }).activeNode
            }
            const activeConnect = this.alivedConnection[uid];
            if (activeConnect) {
                this.end(uid, activeConnect)
            }
            AvailabilityRegistry.clear(uid)
            DatabaseCache.clearDatabaseCache(uid)
        } catch (error) {
            Console.error(error)
        }

    }

    public static changeActive(connectionNode: Node) {
        this.activeNode = connectionNode;
        Global.updateStatusBarItems(connectionNode);
        // No tree refresh here. This runs whenever the active editor changes, and opening a
        // generated statement - an ALTER template from a column click, for one - switches the
        // editor. The tree then rebuilt every open branch for nothing, which on screen is the
        // tree collapsing and coming back. Only a change to the connections themselves
        // (Node.indent) has to refresh it.
    }

    public static getConnection(connectionNode: Node, getRequest: GetRequest = {}): Promise<IConnection> {
        if (!connectionNode) {
            throw new Error(vscode.l10n.t("Connection is dead!"))
        }
        const key = getRequest.sessionId || connectionNode.getConnectId();
        const forced = !!getRequest.force;

        // one attempt per connection, shared: expanding a branch twice, or a reload asking
        // while the first answer is still on its way, must not open a second socket
        const inFlight = this.pending.get(key);
        if (inFlight) {
            return inFlight;
        }

        // a connection that just failed answers from memory until the cooldown passes; a
        // background caller must not turn a dead network into a stream of sockets
        if (!forced && AvailabilityRegistry.isCoolingDown(key)) {
            const cached = AvailabilityRegistry.get(key);
            return Promise.reject(new Error(cached.lastError || vscode.l10n.t("Connection is not available.")));
        }

        const attempt = this.open(connectionNode, key, getRequest, forced);
        this.pending.set(key, attempt);
        const forget = () => {
            if (this.pending.get(key) === attempt) {
                this.pending.delete(key);
            }
        };
        attempt.then(forget, forget);
        return attempt;
    }

    /**
     * Tries to reach the connection. A forced call gets up to five tries with a growing
     * timeout and a jittered pause; a background call gets one, so a hundred unreachable
     * connections cost a hundred short attempts and nothing more.
     */
    private static async open(connectionNode: Node, key: string, getRequest: GetRequest, forced: boolean): Promise<IConnection> {
        let lastAttempt = 0;
        // a connection that is red stays red while something retries it in the background:
        // only the user asking again may clear it
        const wasOffline = AvailabilityRegistry.get(key).state === "offline";
        try {
            const { value } = await withRetries(
                (attempt) => {
                    if (forced || !wasOffline) {
                        AvailabilityRegistry.markConnecting(key, attempt);
                        // a connect has to be visible while it runs, wherever it was started
                        Global.updateStatusBarItems(connectionNode);
                    }
                    return AttemptLimiter.run(() => this.connectOnce(connectionNode, key, getRequest, attempt, forced), forced);
                },
                {
                    forced,
                    onAttempt: (attempt) => {
                        lastAttempt = attempt;
                        Console.debug(`connect ${key}, attempt ${attempt}${forced ? "" : " (single try)"}`);
                    },
                },
            );
            // only the user clears the red: a background call that quietly found the socket
            // alive again must not make a dead connection look healthy on its own
            if (forced || !wasOffline) {
                AvailabilityRegistry.markOnline(key);
            }
            // back to what the status bar showed before the attempt: the active connection, or
            // the one that just came up when nothing else is active
            Global.updateStatusBarItems(this.activeNode || connectionNode);
            return value;
        } catch (error) {
            Console.error(`connect ${key} failed: ${messageOf(error)}`);
            AvailabilityRegistry.markOffline(key, error, lastAttempt || 1);
            Global.updateStatusBarItems(connectionNode);
            throw error instanceof Error ? error : new Error(messageOf(error));
        }
    }

    /** One connection attempt: reuse a live socket, or build a new one and open it. */
    private static async connectOnce(connectionNode: Node, key: string, getRequest: GetRequest, attempt: number, forced: boolean): Promise<IConnection> {
        NodeUtil.of(connectionNode)
        const connection = this.alivedConnection[key];
        void DbTreeDataProvider.markUsed(connectionNode);
        Console.info(`connect ${connectionNode.dbType} ${connectionNode.host || connectionNode.dbPath || ""}${connectionNode.port ? ":" + connectionNode.port : ""}${connectionNode.usingSSH ? " over ssh" : ""}`);
        if (connection) {
            if (connection.connection.isAlive()) {
                if (connection.schema != connectionNode.schema) {
                    const sql = connectionNode?.dialect?.pingDataBase(connectionNode.schema);
                    try {
                        if (sql) {
                            await QueryUnit.queryPromise(connection.connection, sql, false)
                        }
                        connection.schema = connectionNode.schema
                        return connection.connection;
                    } catch (err) {
                        ConnectionManager.end(key, connection);
                    }
                } else {
                    return connection.connection;
                }
            }
        }

        const ssh = connectionNode.ssh;
        let connectOption: Node | null = connectionNode;
        if (connectOption.usingSSH) {
            connectOption = await this.tunnelService.createTunnel(connectOption, () => {
                // the tunnel reports its own failure through the returned null; the reason
                // has already been logged, and a second rejection here would race the caller
            })
            if (!connectOption) {
                throw new Error(vscode.l10n.t("create ssh tunnel fail!"));
            }
        }
        const newConnection = await this.create(connectOption);
        // ssh is only set for tunnel connections; getActiveConnectByKey is only used for those.
        this.alivedConnection[key] = { connection: newConnection, ssh: ssh as SSHConfig };
        this.probes.delete(key);
        try {
            await withTimeout(
                new Promise<void>((resolve, reject) => {
                    newConnection.connect((err: Error | null) => (err ? reject(err) : resolve()));
                }),
                // a background attempt gets less time: nobody is waiting for it, and a
                // hundred of them must not hold the limiter for a minute
                attemptTimeout(attempt, forced ? (connectionNode.connectTimeout || 5000) : Math.min(connectionNode.connectTimeout || 5000, 2500)),
                `Connect to ${connectionNode.label || connectionNode.host || connectionNode.dbPath || "the server"}`,
            );
        } catch (error) {
            this.end(key, this.alivedConnection[key]);
            throw error;
        }
        try {
            if (connectionNode?.dialect) {
                const sql = connectionNode?.dialect?.pingDataBase(connectionNode.schema);
                if (connectionNode.schema && sql) {
                    await QueryUnit.queryPromise(newConnection, sql, false)
                }
            }
        } catch (error) {
            Console.error(`ping database after connect failed: ${messageOf(error)}`)
        }
        return newConnection;
    }

    private static async create(opt: Node): Promise<IConnection> {
        try {
            return await createConnection(opt);
        } catch (error) {
            // Log the type only: opt is the full node, so stringifying it wrote the
            // password, SSH credentials and access keys into the output channel.
            Console.error(`create connection failed: unsupported dbType ${opt?.dbType}`)
            throw error instanceof Error ? error : new Error(vscode.l10n.t('no dbType'))
        }
    }

    /**
     * Closes an open connection and forgets it. A row that says "closed" must not still hold a
     * session, so the flag and the socket are changed together.
     */
    /** Last health-check answer per connection, and the probes still running. */
    private static readonly probes = new Map<string, { alive: boolean; at: number }>();
    private static readonly probesInFlight = new Map<string, Promise<boolean>>();

    public static close(key: string): void {
        this.probes.delete(key);
        const wrapper = this.alivedConnection[key];
        this.end(key, wrapper || null);
        AvailabilityRegistry.clear(key);
        DatabaseCache.clearDatabaseCache(key);
    }

    private static end(key: string, connection: ConnectionWrapper | null) {
        this.alivedConnection[key] = null
        this.probes.delete(key)
        try {
            this.tunnelService.closeTunnel(key)
            connection?.connection.end();
        } catch (error) {
            // best effort: a half-dead connection must not block the removal
        }
    }

    public static getByActiveFile(): Node | null {
        if (vscode.window.activeTextEditor) {
            const fileName = vscode.window.activeTextEditor.document.fileName;
            if (fileName.includes('jry.dbclient')) {
                const queryName = path.basename(path.resolve(fileName, '..'))
                const [host, port, database, schema] = queryName
                    .replace(/^.*@@/, '') // new connection id
                    .replace(/#.+$/, '').split('@')
                if (host != null) {
                    const node = NodeUtil.of({ key: queryName.split('@@')[0], host, port: parseInt(port), database, schema });
                    const cache = node.getCache();
                    if (cache) {
                        return cache;
                    }
                }
            }
        }
        return null;
    }

}
