import { EventEmitter } from "events";
import { FieldInfo } from "@/common/typeDef";
import * as sqlstring from 'sqlstring';

/**
 * One driver row: column name to value. The value type is unknown on purpose --
 * each driver decides what a cell holds, and the display code narrows it.
 */
export type Row = Record<string, unknown>;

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

/** A callback-style transaction verb is complete only when its driver answers. */
export function transactionReply(send: (done: (error: Error | null) => void) => void): Promise<void> {
    return new Promise((resolve, reject) => send(error => error ? reject(error) : resolve()));
}
