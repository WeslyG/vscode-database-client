import * as vscode from "vscode";
import { Console } from "@/common/Console";
import { ConfigKey } from "@/common/constants";
import { describeQueryError } from "@/common/errorHints";
import { Global } from "@/common/global";
import { FieldInfo } from "@/common/typeDef";
import { AvailabilityRegistry } from "@/service/connect/availability";
import type { IConnection, ScriptOwner } from "./connection";

/**
 * Every database request goes through here, the way every file-tree request goes through the
 * transport runner.
 *
 * The drivers all answer through a callback and nothing else: when the server stops answering -
 * a dropped socket, a paused container, a query that will never finish - the callback simply
 * never runs. The grid then keeps its spinner forever, there is no way to stop it, and the
 * connection object still claims to be alive. Measured before this existed: a paused MongoDB
 * answered after 15.5 s with the driver's own sentence, and a query on a dead MySQL socket had
 * no bound at all.
 *
 * What this adds, uniformly for every engine:
 *
 *  - a bound: after `queryTimeoutMs` the query is called lost and the caller gets an error
 *    instead of waiting for ever (0 disables the bound);
 *  - a stop: the user can cancel, and the session is dropped so the driver stops working on it -
 *    a single-socket driver queues the next query behind the hung one, so "stop waiting" alone
 *    would leave the connection useless;
 *  - a name: the error and the log say which server and database, in the driver's own words;
 *  - a state: a lost session marks the row offline, a successful user query clears it.
 */

/** A query that is running right now, so it can be stopped from anywhere. */
export interface RunningQuery {
    id: string;
    connectionKey: string;
    sql: string;
    startedAt: number;
}

export interface QueryOutcome<T = unknown> {
    rows: T;
    fields?: FieldInfo[];
    total?: number;
}

export interface QueryRunOptions {
    /** Only this editor may resume a user transaction left open on a pooled session. */
    scriptOwner?: ScriptOwner;
    /** A single editor run, including time spent waiting for the session. */
    signal?: AbortSignal;
    /** Values for a bound query. */
    values?: unknown[];
    /** How long the user waits; 0 means no limit. Defaults to the configured value. */
    timeoutMs?: number;
    /** The exact cancellation key for the session or explicit operation. */
    connectionKey?: string;
    /** The user asked for this query: it may clear a red row and it is worth a notification. */
    userInitiated?: boolean;
}

/** No answer in five minutes means the session is gone, not that the query is slow. */
export const DEFAULT_QUERY_TIMEOUT_MS = 5 * 60 * 1000;

/** The driver's own ways of saying "the session is gone", across engines. */
const LOST_SESSION = new RegExp([
    "no answer within",
    "connection (lost|closed|terminated|is closed)",
    "server closed",
    "socket hang up",
    "ECONNRESET",
    "EPIPE",
    "ETIMEDOUT",
    "topology (is )?closed",
    "interrupted due to server monitor timeout",
    "not connected",
    "Client network socket disconnected",
    "Connection.*interrupted",
    // a cluster driver that found no host at all, and a plain refused socket
    "All host\\(s\\) tried",
    "NoHostAvailable",
    "No node answered",
    "ECONNREFUSED",
].join("|"), "i");

/** One line of a statement for the log, without dumping a whole script. */
function preview(sql: string, limit = 300): string {
    const oneLine = String(sql || "").replace(/\s+/g, " ").trim();
    return oneLine.length > limit ? `${oneLine.slice(0, limit)}…` : oneLine;
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? "");
}

interface SessionOwner {
    online(): void;
    discard(error?: Error): void;
}

export class QueryRunner {

    // A physical session may belong to a shared tree row. Let its owner
    // aggregate status and release resources when a statement drops it.
    private static readonly owners = new WeakMap<IConnection, SessionOwner>();

    public static bindSession(connection: IConnection, owner: SessionOwner): void {
        this.owners.set(connection, owner);
    }

    /** A lost lease closes only its socket. Successful reads still update the owning tree row. */
    public static bindLease(connection: IConnection, pool: IConnection): void {
        this.bindSession(connection, {
            online: () => this.owners.get(pool)?.online(),
            discard: () => connection.end(),
        });
    }

    private static readonly discarded = new WeakSet<IConnection>();

    private static readonly transactionWaits = new WeakMap<IConnection, (error: Error) => void>();

    /** Transaction verbs bypass run(). A closed socket may never reply to them. */
    public static waitForReply(connection: IConnection, reply: void | Promise<void>): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            this.transactionWaits.set(connection, reject);
            Promise.resolve(reply).then(resolve, reject);
            this.ensureAvailable(connection);
        }).finally(() => this.transactionWaits.delete(connection));
    }

    /** Stop only work on this physical connection, including unkeyed setup queries. */
    public static retire(connection: IConnection) {
        this.discarded.add(connection);
        const error = new Error(vscode.l10n.t("Connection is dead!"));
        this.transactionWaits.get(connection)?.(error);
        for (const entry of this.running.values()) {
            if (entry.connection === connection) entry.stop(error);
        }
    }

    public static drop(connection: IConnection, error?: Error) {
        if (this.discarded.has(connection)) return;
        this.discarded.add(connection);
        try {
            const owner = this.owners.get(connection);
            if (owner) owner.discard(error);
            else connection.end();
        } catch {
            // A broken driver's close must not hide the original error.
        }
    }

    // Ordinary queries can run concurrently. Each transaction waits for the
    // previous group and becomes a barrier for all subsequent requests.
    private static readonly queries = new WeakMap<IConnection, Set<Promise<unknown>>>();
    private static readonly barriers = new WeakMap<IConnection, Promise<void>>();

    public static exclusive<T>(connection: IConnection, work: (
        run: (sql: string, values?: unknown[]) => Promise<QueryOutcome>
    ) => Promise<T>, options: QueryRunOptions = {}): Promise<T> {
        const prior = this.queries.get(connection) ?? [];
        this.queries.delete(connection);
        const ready = Promise.allSettled([this.barriers.get(connection), ...prior]);
        const result = ready.then(() => {
            options.signal?.throwIfAborted();
            this.ensureAvailable(connection);
            // Inside the transaction the session already belongs to this caller.
            const run = (session: IConnection) =>
                work((sql, values) => this.execute(session, sql, { ...options, values }));
            return connection.withScriptSession && options.scriptOwner
                ? connection.withScriptSession(run, options.scriptOwner) : run(connection);
        });
        const barrier = result.then(() => undefined, () => undefined);
        this.barriers.set(connection, barrier);
        void barrier.then(() => {
            if (this.barriers.get(connection) === barrier) this.barriers.delete(connection);
        });
        return result;
    }

    public static ensureAvailable(connection: IConnection) {
        if (connection.dead || this.discarded.has(connection)) {
            throw new Error(vscode.l10n.t("Connection is dead!"));
        }
    }

    private static readonly running = new Map<string, RunningQuery & { stop(error: Error): void; connection?: IConnection }>();
    private static counter = 0;

    // Grid Stop must also find a script while it is connecting or queued
    // behind another owner. Cancelling a waiter must not drop that owner's socket.
    private static readonly scripts = new Map<AbortController, ScriptOwner>();

    /** Writes already queued before the lost-transaction warning must not autocommit. */
    public static cancelQueuedScripts(owner: ScriptOwner, error: Error) {
        for (const [controller, script] of this.scripts) {
            if (script !== owner && script.key === owner.key && script.target === owner.target) {
                controller.abort(error);
            }
        }
    }

    public static async cancellableScript(owner: ScriptOwner, controller: AbortController, work: () => Promise<void>): Promise<void> {
        const cancelled = new Promise<never>((_, reject) => {
            controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
        });
        this.scripts.set(controller, owner);
        try {
            controller.signal.throwIfAborted();
            await Promise.race([work(), cancelled]);
        } finally {
            this.scripts.delete(controller);
        }
    }

    /** The bound for one query, from the setting. A negative or missing value means "no limit". */
    public static timeoutMs(): number {
        const configured = Number(Global.getConfig<number>(ConfigKey.QUERY_TIMEOUT_MS, DEFAULT_QUERY_TIMEOUT_MS));
        if (!Number.isFinite(configured)) {
            return DEFAULT_QUERY_TIMEOUT_MS;
        }
        return Math.max(configured, 0);
    }

    /** Queries running right now, optionally only those of one connection. */
    public static active(connectionKey?: string): RunningQuery[] {
        const all = [...QueryRunner.running.values()];
        return connectionKey ? all.filter((query) => query.connectionKey === connectionKey) : all;
    }

    /**
     * Stops the queries of one connection (or all of them).
     *
     * The session is dropped on purpose: every driver here has one socket, and a query the
     * server is still working on holds it, so the next click would queue behind a query nobody
     * is waiting for any more. The next action reconnects.
     */
    public static cancel(connectionKey?: string, reason = "Cancelled by the user"): boolean {
        const targets = QueryRunner.active(connectionKey);
        for (const query of targets) {
            const entry = QueryRunner.running.get(query.id);
            entry?.stop(new Error(reason));
            if (entry?.connection) QueryRunner.drop(entry.connection);
            QueryRunner.running.delete(query.id);
        }
        if (targets.length) {
            Console.info(`query: cancelled ${targets.length} running request(s)`);
        }
        let stopped = targets.length > 0;
        for (const [controller, owner] of this.scripts) {
            if (!connectionKey || connectionKey === owner.target) {
                controller.abort(new Error(reason));
                stopped = true;
            }
        }
        return stopped;
    }

    /**
     * Runs one statement and always settles: with rows, or with an error that says what happened.
     */
    public static run<T = unknown>(connection: IConnection, sql: string, options: QueryRunOptions = {}): Promise<QueryOutcome<T>> {
        if (connection.transactionOwner) {
            // Bypass only the barrier held by this scope. Run on the original
            // session so stop, eviction and connection status still find it.
            try {
                this.ensureAvailable(connection);
                return this.execute<T>(connection.transactionOwner, sql, options);
            } catch (error) {
                return Promise.reject(error);
            }
        }
        let group = this.queries.get(connection);
        if (!group) {
            group = new Set();
            this.queries.set(connection, group);
        }
        const result = this.execute<T>(connection, sql, options, this.barriers.get(connection));
        group.add(result);
        const release = () => group.delete(result);
        void result.then(release, release);
        return result;
    }

    private static execute<T>(connection: IConnection, sql: string, options: QueryRunOptions, after?: Promise<void>): Promise<QueryOutcome<T>> {
        const timeoutMs = options.timeoutMs ?? QueryRunner.timeoutMs();
        const id = `query-${++QueryRunner.counter}`;
        const connectionKey = options.connectionKey || "";
        const startedAt = Date.now();
        const span = Console.span(`sql ${preview(sql, 60)}`);
        Console.debug(`sql: ${preview(sql)}${options.values && options.values.length ? ` [${options.values.length} binds]` : ""}`);

        return new Promise<QueryOutcome<T>>((resolve, reject) => {
            let settled = false;
            let timer: NodeJS.Timeout | undefined;

            const finish = (error: Error | null, outcome?: QueryOutcome<T>) => {
                if (settled) {
                    return;
                }
                settled = true;
                options.signal?.removeEventListener("abort", abort);
                if (timer) {
                    clearTimeout(timer);
                }
                QueryRunner.running.delete(id);
                const elapsed = Date.now() - startedAt;
                if (error) {
                    if (QueryRunner.isLostSession(error)) {
                        const owner = QueryRunner.owners.get(connection);
                        if (owner) QueryRunner.drop(connection, error);
                        else if (connectionKey) AvailabilityRegistry.markOffline(connectionKey, error, 1, 0);
                    }
                    span.failed(error);
                    Console.debug(`sql failed after ${elapsed}ms: ${messageOf(error)}`);
                    reject(error);
                    return;
                }
                if (options.userInitiated && connectionKey) {
                    const owner = QueryRunner.owners.get(connection);
                    if (owner) owner.online();
                    else AvailabilityRegistry.markOnline(connectionKey);
                }
                span.done();
                const rows = outcome?.rows;
                Console.debug(`sql ok in ${elapsed}ms, ${Array.isArray(rows) ? rows.length : 0} row(s)`);
                resolve(outcome as QueryOutcome<T>);
            };

            const entry: RunningQuery & { stop: (error: Error) => void; connection?: IConnection } = {
                id,
                connectionKey,
                sql,
                startedAt,
                stop: (error: Error) => finish(error),
            };
            QueryRunner.running.set(id, entry);
            const abort = () => {
                entry.stop(options.signal!.reason);
                if (entry.connection) QueryRunner.drop(entry.connection);
            };
            if (options.signal?.aborted) return abort();
            options.signal?.addEventListener("abort", abort);

            const handler = (error: Error | null, rows?: unknown, fields?: FieldInfo[], total?: number) => {
                if (error) {
                    finish(QueryRunner.describe(error, connection));
                    return;
                }
                finish(null, { rows: rows as T, fields, total });
            };

            const start = () => {
                if (settled) return; // cancelled while waiting for a transaction
                try {
                    QueryRunner.ensureAvailable(connection);
                    entry.connection = connection;
                    if (timeoutMs > 0) {
                        timer = setTimeout(() => {
                            const seconds = Math.round(timeoutMs / 1000);
                            const error = new Error(`no answer within ${seconds} s: the server may have stopped answering. The connection was reset; run the statement again to reconnect.`);
                            finish(error);
                            QueryRunner.drop(connection, error);
                        }, timeoutMs);
                    }
                    // Only take the bind path when there is something to bind: several drivers
                    // switch protocol when given a values array, which forbids multi-statement text.
                    if (options.values && options.values.length) {
                        connection.query(sql, options.values, handler);
                    } else {
                        connection.query(sql, handler);
                    }
                } catch (error) {
                    finish(QueryRunner.describe(error, connection));
                }
            };
            if (after) void after.then(start);
            else start();
        });
    }

    /** Does this error mean the session died rather than "the statement is wrong"? */
    public static isLostSession(error: unknown): boolean {
        return LOST_SESSION.test(messageOf(error));
    }

    /** The driver's sentence, with the endpoint and the likely reason in front of it. */
    private static describe(error: unknown, connection: IConnection): Error {
        const source = error instanceof Error ? error : new Error(messageOf(error));
        const node = (connection as unknown as { node?: { host?: string; port?: number | null; database?: string } }).node;
        const described = describeQueryError(source, node);
        if (described === source.message) {
            return source;
        }
        const describedError = new Error(described);
        describedError.stack = source.stack;
        return describedError;
    }
}
