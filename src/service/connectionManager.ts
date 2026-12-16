import * as path from "path";
import * as vscode from "vscode";
import { Global } from "../common/global";
import { Node } from "../model/interface/node";
import { QueryUnit } from "./queryUnit";
import { QueryRunner } from "./connect/queryRunner";
import { sessionKey } from "./sessionKey";
import { DatabaseCache } from "./common/databaseCache";
import { NodeUtil } from "../model/nodeUtil";
import { SSHTunnelService, TunnelLease } from "./tunnel/sshTunnelService";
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

interface SessionOwner {
    key: string;
    profile: string;
    rows: Set<string>;
    sessionId?: string;
}

interface ConnectionWrapper extends SessionOwner {
    connection: IConnection;
    tunnel?: TunnelLease;
    schema?: string;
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
    private static readonly sessions = new Map<string, ConnectionWrapper>();
    private static tunnelService = new SSHTunnelService();
    /** The attempt in flight per connection, so ten callers share one socket. */
    private static readonly pending = new Map<string, SessionOwner & { promise: Promise<IConnection> }>();

    public static tryGetConnection(): Node {

        return this.getByActiveFile() || this.activeNode;
    }

    private static entries(row: string): ConnectionWrapper[] {
        return [...this.sessions.values()].filter(entry => entry.rows.has(row));
    }

    public static getTunnelPort(row: string): number {
        const tunnel = this.entries(row).find(entry => entry.tunnel)?.tunnel;
        if (!tunnel) throw new Error(vscode.l10n.t("create ssh tunnel fail!"));
        return tunnel.node.port;
    }

    /** A tree row can have several live schemas. Prefer a session that is still usable. */
    public static peek(key: string): IConnection | undefined {
        const entries = this.entries(key);
        return (entries.find(entry => entry.connection.isAlive()) || entries[0])?.connection;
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
        const entries = this.entries(key);
        if (!entries.length) return undefined;
        const answers = await Promise.all(entries.map(entry => this.probeSession(key, entry.connection, options)));
        return answers.some(Boolean);
    }

    private static async probeSession(key: string, connection: IConnection, options: { maxAgeMs?: number; timeoutMs?: number }) {
        const maxAgeMs = options.maxAgeMs ?? 15000;
        const timeoutMs = options.timeoutMs ?? 3000;
        const cached = this.probes.get(connection);
        if (cached && Date.now() - cached.at < maxAgeMs) {
            return cached.alive;
        }
        const inFlight = this.probesInFlight.get(connection);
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
            const stillThere = this.entries(key).some(entry => entry.connection === connection);
            if (stillThere) {
                this.probes.set(connection, { alive, at: Date.now() });
            }
            return alive;
        })().finally(() => {
            this.probesInFlight.delete(connection);
        });
        this.probesInFlight.set(connection, probe);
        return probe;
    }

    public static removeConnection(uid: string) {

        // Explicit operation ids are exact aliases, never tree-id prefixes.
        const operations = [...this.sessions.values()].filter(entry => entry.sessionId === uid);
        if (operations.length) {
            for (const entry of operations) this.discard(entry);
            return;
        }
        if (this.activeNode?.getConnectId() === uid) {
            delete (ConnectionManager as { activeNode?: Node }).activeNode;
        }
        this.close(uid);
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
        NodeUtil.of(connectionNode);
        const key = sessionKey(connectionNode, getRequest.sessionId);
        const row = connectionNode.getConnectId();
        const forced = !!getRequest.force;

        // one attempt per connection, shared: expanding a branch twice, or a reload asking
        // while the first answer is still on its way, must not open a second socket
        const inFlight = this.pending.get(key);
        if (inFlight) {
            inFlight.rows.add(row);
            return inFlight.promise;
        }

        // a connection that just failed answers from memory until the cooldown passes; a
        // background caller must not turn a dead network into a stream of sockets
        if (!forced && this.coolingDown(row)) {
            const cached = AvailabilityRegistry.get(row);
            return Promise.reject(new Error(cached.lastError || vscode.l10n.t("Connection is not available.")));
        }

        const rows = this.sessions.get(key)?.rows || new Set([connectionNode.getConnectId({ profile: true })]);
        rows.add(row);
        const owner = { key, profile: connectionNode.key, rows, sessionId: getRequest.sessionId };
        const attempt = this.open(connectionNode, owner, forced);
        this.pending.set(key, { ...owner, promise: attempt });
        const forget = () => {
            if (this.pending.get(key)?.promise === attempt) {
                this.pending.delete(key);
            }
        };
        attempt.then(forget, forget);
        return attempt;
    }

    private static coolingDown(key: string) {
        return AvailabilityRegistry.isCoolingDown(key) && !this.peek(key)?.isAlive();
    }

    /**
     * Tries to reach the connection. A forced call gets up to five tries with a growing
     * timeout and a jittered pause; a background call gets one, so a hundred unreachable
     * connections cost a hundred short attempts and nothing more.
     */
    private static async open(connectionNode: Node, owner: SessionOwner, forced: boolean): Promise<IConnection> {
        const key = connectionNode.getConnectId();
        let lastAttempt = 0;
        let setupFailed = false;
        // a connection that is red stays red while something retries it in the background:
        // only the user asking again may clear it
        const wasOffline = AvailabilityRegistry.get(key).state === "offline";
        try {
            const { value } = await withRetries(
                (attempt) => {
                    if (forced || !wasOffline) {
                        AvailabilityRegistry.markConnecting(key, attempt);
                        for (const row of owner.rows) {
                            if (row !== key && !this.peek(row)) AvailabilityRegistry.markConnecting(row, attempt);
                        }
                        // a connect has to be visible while it runs, wherever it was started
                        Global.updateStatusBarItems(connectionNode);
                    }
                    return AttemptLimiter.run(() => this.connectOnce(connectionNode, owner, attempt, forced), forced);
                },
                {
                    forced,
                    onAttempt: (attempt) => {
                        lastAttempt = attempt;
                        Console.debug(`connect ${key}, attempt ${attempt}${forced ? "" : " (single try)"}`);
                    },
                },
            );
            if ("setupError" in value) {
                setupFailed = true;
                throw value.setupError;
            }
            // only the user clears the red: a background call that quietly found the socket
            // alive again must not make a dead connection look healthy on its own
            if (forced || !wasOffline) {
                AvailabilityRegistry.markOnline(key);
                for (const row of owner.rows) if (row !== key) AvailabilityRegistry.markOnline(row);
            }
            // back to what the status bar showed before the attempt: the active connection, or
            // the one that just came up when nothing else is active
            Global.updateStatusBarItems(this.activeNode || connectionNode);
            return value;
        } catch (error) {
            Console.error(`connect ${key} failed: ${messageOf(error)}`);
            for (const row of owner.rows) {
                if (this.peek(row)?.isAlive()) AvailabilityRegistry.markOnline(row);
                else if (setupFailed) AvailabilityRegistry.clear(row);
                else AvailabilityRegistry.markOffline(row, error, lastAttempt || 1);
            }
            Global.updateStatusBarItems(connectionNode);
            throw error instanceof Error ? error : new Error(messageOf(error));
        }
    }

    /** One connection attempt: reuse a live socket, or build a new one and open it. */
    private static async connectOnce(connectionNode: Node, owner: SessionOwner, attempt: number, forced: boolean): Promise<IConnection | { setupError: unknown }> {
        void DbTreeDataProvider.markUsed(connectionNode);
        const previous = this.sessions.get(owner.key);
        if (previous?.connection.isAlive()) return previous.connection;
        if (previous) this.end(previous);

        const tunnel = connectionNode.usingSSH ? await this.tunnelService.acquire(connectionNode) : undefined;
        let connection: IConnection | undefined;
        let selecting = false;
        try {
            const driver = await this.create(tunnel?.node || connectionNode);
            connection = driver;
            await withTimeout(
                new Promise<void>((resolve, reject) => {
                    driver.connect(err => err ? reject(err) : resolve());
                }),
                attemptTimeout(attempt, forced ? (connectionNode.connectTimeout || 5000) : Math.min(connectionNode.connectTimeout || 5000, 2500)),
                `Connect to ${connectionNode.label || connectionNode.host || connectionNode.dbPath || "the server"}`,
            );
            selecting = true;
            const schema = connectionNode.schema;
            const sql = schema && connectionNode.dialect?.pingDataBase(schema);
            if (sql) await QueryUnit.queryPromise(driver, sql, false);

            selecting = false;
            const entry = { ...owner, connection, schema, tunnel };
            this.sessions.set(owner.key, entry);
            QueryRunner.bindSession(driver, {
                online: () => {
                    if (this.sessions.get(entry.key) === entry) {
                        for (const row of entry.rows) AvailabilityRegistry.markOnline(row);
                    }
                },
                discard: error => this.discard(entry, error),
            });
            return driver;
        } catch (error) {
            this.release(connection, tunnel);
            // A rejected USE is specific to one target. Do not retry it as a
            // transport problem or impose the row cooldown on other schemas.
            if (selecting) return { setupError: error };
            throw error;
        }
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

    private static readonly probes = new WeakMap<IConnection, { alive: boolean; at: number }>();
    private static readonly probesInFlight = new WeakMap<IConnection, Promise<boolean>>();

    public static close(key: string): void {
        for (const entry of this.entries(key)) this.discard(entry);
        AvailabilityRegistry.clear(key);
        DatabaseCache.clearDatabaseCache(key);
    }

    private static discard(entry: ConnectionWrapper, error?: Error) {
        if (this.sessions.get(entry.key) !== entry) return;
        this.end(entry);
        for (const row of entry.rows) {
            if (this.peek(row)?.isAlive()) AvailabilityRegistry.markOnline(row);
            else if (error) AvailabilityRegistry.markOffline(row, error, 1, 0);
            else AvailabilityRegistry.clear(row);
        }
    }

    private static end(entry: ConnectionWrapper) {
        this.sessions.delete(entry.key);
        this.release(entry.connection, entry.tunnel);
    }

    private static release(connection?: IConnection, tunnel?: TunnelLease) {
        try {
            connection?.end();
        } catch {
            // A half-dead driver must not prevent releasing the tunnel.
        }
        try {
            tunnel?.release();
        } catch (error) {
            Console.error(error);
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
