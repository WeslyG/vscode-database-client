import { EventEmitter } from "events";
import { FieldInfo } from "@/common/typeDef";
import * as sqlstring from 'sqlstring';
import { l10n } from "vscode";
import { DriverTimeout, withTimeout } from "./connectSupport";
import { QueryRunner } from "./queryRunner";

/**
 * One driver row: column name to value. The value type is unknown on purpose --
 * each driver decides what a cell holds, and the display code narrows it.
 */
export type Row = Record<string, unknown>;

export interface ScriptOwner {
    key: object | string;
    target: string;
    signal: AbortSignal;
    closed?: boolean;
    onClose?: (close: () => void) => { dispose(): void };
}

export abstract class IConnection {
    public dumpMode: boolean = false;
    public dead: boolean = false;
    /** Set by connect(), cleared by end(); the default isAlive() reads it. */
    public connected: boolean = false;
    abstract query(sql: string, callback?: queryCallback): void | EventEmitter;
    abstract query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    /**
     * Rows as they arrive, for a caller that cannot hold a whole table in memory (a dump).
     *
     * It exists because callback-style `query` is not enough: mysql2 only emits per-row events
     * when nobody is collecting the rows, so a streaming reader attached to a callback query
     * receives nothing at all. A driver that cannot stream returns undefined and the caller
     * falls back to a collected query.
     */
    streamQuery(_sql: string): EventEmitter | undefined {
        return undefined;
    }
    abstract connect(callback: (err: Error | null) => void): void;
    abstract beginTransaction(callback: (err: Error | null) => void): void;
    abstract rollback(): void | Promise<void>;
    abstract commit(): void | Promise<void>;
    abstract end(): void;

    /** Only pooled drivers need to reserve a handle for an entire editor script. */
    withScriptSession?<T>(work: (session: IConnection) => Promise<T>, owner: ScriptOwner): Promise<T>;

    /** An active transaction scope already owns its parent's execution barrier. */
    readonly transactionOwner?: IConnection;

    withTransaction<T>(work: (tx: IConnection) => Promise<T>): Promise<T> {
        return QueryRunner.exclusive(this, async () => {
            const timeout = QueryRunner.timeoutMs();
            const wait = (reply: void | Promise<void>, verb: string) => {
                const pending = QueryRunner.waitForReply(this, reply);
                return timeout ? withTimeout(pending, timeout, verb) : pending;
            };
            try {
                await wait(transactionReply(done => this.beginTransaction(done)), "BEGIN");
            } catch (error) {
                if (QueryRunner.isLostSession(error) || this.dead || error instanceof DriverTimeout) {
                    QueryRunner.drop(this);
                }
                throw error;
            }

            const tx = new TransactionScope(this);
            let committing = false;
            try {
                const result = await work(tx);
                tx.dead = true;
                QueryRunner.ensureAvailable(this);
                committing = true;
                await wait(this.commit(), "COMMIT");
                return result;
            } catch (error) {
                tx.dead = true;
                if (committing && !commitRejected(error)) {
                    // The server may already have committed. Never replay or send
                    // another statement on a connection with an unknown outcome.
                    QueryRunner.drop(this);
                    const advice = l10n.t("Commit outcome unknown. Verify the data before saving again.");
                    throw new Error(`${advice} ${error instanceof Error ? error.message : String(error)}`);
                }
                try {
                    QueryRunner.ensureAvailable(this);
                    await wait(this.rollback(), "ROLLBACK");
                } catch {
                    // Preserve the statement or constraint error for the user.
                    QueryRunner.drop(this);
                }
                throw error;
            }
        });
    }
    /**
     * Most connectors only need the flag, and a connector whose driver can say more
     * (a pool state, a socket check) overrides this with super.isAlive() && ...
     */
    isAlive(): boolean {
        return !this.dead && this.connected;
    }

    /**
     * A real check that the server still answers, for engines whose client keeps no usable
     * state. The default is the flag: a local file (SQLite, DuckDB) has nothing to ask, and a
     * connector whose driver exposes a socket or pool state overrides isAlive() instead.
     *
     * Callers must bound it: a probe goes over the network, and the whole point is that the
     * network may not answer. ConnectionManager.probe() does that and caches the answer.
     */
    async probe(): Promise<boolean> {
        return this.isAlive();
    }
    convertToDump(row: Row): Row {
        for (const key in row) {
            const element = row[key];
            if (element == null) {
                row[key] = 'NULL'
            } else {
                row[key] = sqlstring.escape(element)
            }
        }
        return row;
    }
}


/**
 * fieldInfo, need name/orgTable
 *
 * `results` is a row list for SELECT and a driver-specific object (affectedRows,
 * ...) for DML: `unknown` here, narrowed by each caller that knows what it asked.
 */
export type queryCallback = (err: Error | null, results?: unknown, fields?: FieldInfo[], total?: number) => void;



/**
 * Connectors whose engine has no transactions at all. Asking for one is an error rather than
 * a silent no-op: a batch that cannot be rolled back would apply half of the user's edits,
 * and before this class existed the call simply never answered, leaving the promise pending.
 */
export abstract class NoTransactionConnection extends IConnection {
    constructor(readonly engineName: string) {
        super();
    }

    beginTransaction(callback: (err: Error | null) => void): void {
        callback(new Error(`${this.engineName} connection does not support transactions.`));
    }

    rollback(): void {
        // nothing was opened
    }

    commit(): void {
        // nothing to commit
    }
}

/**
 * Connectors that can run a batch but cannot undo it. The calls are accepted so that
 * multi-statement editors keep working; the statements run one by one.
 */
export abstract class NonAtomicTransactionConnection extends IConnection {
    async withTransaction<T>(_work: (tx: IConnection) => Promise<T>): Promise<T> {
        throw new Error(l10n.t("This connection does not support atomic saves."));
    }

    beginTransaction(callback: (err: Error | null) => void): void {
        callback(null);
    }

    rollback(): void {
        // the statements already ran; there is nothing to roll back
    }

    commit(): void {
        // nothing to commit
    }
}

/**
 * Connectors that speak the transaction as ordinary statements: BEGIN, COMMIT, ROLLBACK.
 * The subclasses that share this (postgres) used to spell the
 * same three lines out on their own.
 */
export abstract class StatementTransactionConnection extends IConnection {
    beginTransaction(callback: (err: Error | null) => void): void {
        this.query("BEGIN", callback);
    }

    rollback(): Promise<void> {
        return transactionReply(done => this.query("ROLLBACK", done));
    }

    commit(): Promise<void> {
        return transactionReply(done => this.query("COMMIT", done));
    }
}

/** Explicit negative acknowledgement, even if the driver supplied no SQLSTATE. */
export class CommitRejected extends Error {}

/** The work callback can query the session but cannot open a nested transaction. */
class TransactionScope extends NoTransactionConnection {
    constructor(readonly transactionOwner: IConnection) {
        super("Transaction");
        this.connected = true;
    }
    query(sql: string, values?: unknown, callback?: queryCallback) {
        QueryRunner.ensureAvailable(this);
        QueryRunner.ensureAvailable(this.transactionOwner);
        return this.transactionOwner.query(sql, values, callback);
    }
    connect(done: (error: Error | null) => void) { done(null); }
    end() { this.dead = true; }
}

function commitRejected(error: unknown): boolean {
    // SQLSTATE 40003 (statement completion unknown) is deliberately excluded.
    if (error instanceof CommitRejected) return true;
    const driver = error as { code?: string, sqlState?: string, errorNum?: number };
    const state = driver?.sqlState ?? driver?.code ?? "";
    return state === "ERR_SQLITE_ERROR" || driver?.errorNum === 2091
        || /^(23[0-9A-Z]{3}|40001|40002|40P01)$/.test(state);
}

/** A callback-style transaction verb is complete only when its driver answers. */
export function transactionReply(send: (done: (error: Error | null) => void) => void): Promise<void> {
    return new Promise((resolve, reject) => send(error => error ? reject(error) : resolve()));
}
