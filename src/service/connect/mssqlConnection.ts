
import { EventEmitter } from "events"
import { l10n } from "vscode"
import { FieldInfo } from "@/common/typeDef"
import { IConnection, Row, ScriptOwner, queryCallback, transactionReply } from "./connection"
import { QueryRunner } from "./queryRunner"
import { IpoolConnection } from "./pool/poolConnection"
import { ConnectionPool } from "./pool/connectionPool"
import * as dateFormat from 'date-format';
import { answerError, withTimeout } from "./connectSupport";
import { buildTlsOptions } from "./tls";
import { SqlNodeOptions } from "@/model/interface/nodeOptions";

/**
 * src/bin/tedious.js is a prebuilt bundle shipped without declarations, so the
 * small surface this connection uses is declared here.
 */
interface TediousColumnMetadata {
    colName: string;
    tableName?: string;
}

interface TediousColumnValue {
    metadata: { colName: string };
    value: unknown;
}

interface TediousRequest extends EventEmitter {
    /** How many rows a DML statement touched; tedious fills it in when the request completes. */
    rowCount?: number;
    on(event: "columnMetadata", listener: (columns: TediousColumnMetadata[]) => void): this;
    on(event: "row", listener: (columns: TediousColumnValue[]) => void): this;
}

interface TediousConnection extends EventEmitter {
    inTransaction: boolean;
    reset(callback: (err?: Error | null) => void): void;
    execSqlBatch(request: TediousRequest): void;
    execSql(request: TediousRequest): void;
    beginTransaction(callback: (err?: Error | null) => void): void;
    rollbackTransaction(callback: (err?: Error | null) => void): void;
    commitTransaction(callback: (err?: Error | null) => void): void;
    close(): void;
}

interface ConnectionConfig {
    server: string;
    options: {
        port?: number;
        instanceName?: string;
        useUTC: boolean;
        trustServerCertificate: boolean;
        cryptoCredentialsDetails?: import("tls").SecureContextOptions;
        database?: string;
        connectTimeout: number;
        requestTimeout: number;
        encrypt?: boolean;
        validateBulkLoadParameters?: boolean;
    };
    authentication: {
        type?: string;
        options: {
            domain?: string;
            userName: string;
            password?: string;
        };
    };
}

interface TediousModule {
    Connection: new (config: ConnectionConfig) => TediousConnection;
    // tedious hands the callback (err, rowCount): the count is how a DML statement reports itself
    Request: new (sql: string, callback: (err?: Error | null, rowCount?: number) => void) => TediousRequest;
}

const { Connection, Request } = require("@/bin/tedious") as TediousModule;

/**
 * tedious not support connection queue, so need using pool.
 * http://tediousjs.github.io/tedious/getting-started.html
 */
export class MSSqlConnnection extends ConnectionPool<TediousConnection>{
    private config: ConnectionConfig;
    constructor(node: SqlNodeOptions) {
        super()
        // Tedious defaults Encrypt to true, independently of the shared Use SSL switch.
        const tls = buildTlsOptions(node, { enabled: node.encrypt ?? true });
        this.config = {
            server: node.host,
            options: {
                port: node.instanceName?undefined:parseInt(String(node.port)),
                instanceName: node.instanceName,
                useUTC: false,
                trustServerCertificate: tls?.rejectUnauthorized === false,
                cryptoCredentialsDetails: tls && { ca: tls.ca, cert: tls.cert, key: tls.key },
                database: node.database || undefined,
                connectTimeout: node.connectTimeout ? parseInt(String(node.connectTimeout)) : 5000,
                requestTimeout: node.requestTimeout ? parseInt(String(node.requestTimeout)) : 10000,
                encrypt: node.encrypt,
                // tedious warns that its default will flip in the next major version; say
                // which one we mean instead of printing a deprecation on every connect
                validateBulkLoadParameters: false
            },
            authentication: {
                // the form defaults this to "default"; a node that arrives without it
                // (an older connection, a programmatic one) made tedious reject the config
                type: node.authType || "default",
                options: {
                    domain: node.domain,
                    userName: node.user,
                    password: node.password,
                }
            }
        };
    }
    isAlive(): boolean {
        return !this.dead && this.hasConnection();
    }

    /** One statement through the pool: it also proves the pool can hand a connection out. */
    async probe(): Promise<boolean> {
        if (!this.isAlive()) {
            return false;
        }
        return new Promise<boolean>((resolve) => {
            this.query("SELECT 1", (error: Error | null) => resolve(!error));
        });
    }

    private readonly leases = new Map<TediousConnection, SqlServerSession>();
    private readonly editors = new Map<ScriptOwner["key"], SqlServerSession>();
    // A pool with no remaining sockets can be replaced between clicks. Only
    // keep the interrupted editor/target identity, never a dead lease or panel.
    private static readonly lostEditors = new WeakMap<object, Set<string>>();
    // Programmatic view IDs have no close event. Consume these warnings on
    // the next attempt. Evicting by age could silently autocommit that attempt.
    private static readonly lostViews = new Set<string>();

    private static lostTransactions(owner: ScriptOwner) {
        if (typeof owner.key === "string") {
            return { lost: this.lostViews, target: JSON.stringify([owner.key, owner.target]) };
        }
        let lost = this.lostEditors.get(owner.key);
        if (!lost) {
            lost = new Set<string>();
            this.lostEditors.set(owner.key, lost);
        }
        return { lost, target: owner.target };
    }
    // Retained user transactions cannot consume the two shared slots, or
    // a queued third editor may prevent either owner from running ROLLBACK.
    protected get capacity() { return 2 + this.editors.size; }

    query(sql: string, values?: unknown, callback?: queryCallback) {
        const event = new EventEmitter();
        const done = callback ?? (typeof values === "function" ? values as queryCallback : undefined);
        void this.getConnection(entry => {
            const driver = entry.actual;
            if (!driver) {
                answerError(event, done, this.unavailable());
                return;
            }
            execute(driver, sql, this.dumpMode, false, event, done, () => {
                if (driver.inTransaction) this.endConnnection(entry);
                else this.release(entry);
            });
        });
        return event;
    }

    private unavailable() {
        return this.lastError ?? new Error("SqlServer connection is not available.");
    }

    connect(callback: (err: Error | null) => void): void {
        // The login itself creates the first pooled connection.
        void this.getConnection(entry => {
            if (!entry.actual) return callback(this.unavailable());
            this.release(entry);
            callback(null);
        });
    }

    protected newConnection(callback: (err: Error | null, connection: TediousConnection) => void): void {
        const driver = new Connection(this.config);
        const failed = (err: Error) => finish(err);
        const ended = () => finish(new Error("Connection closed"));
        const finish = (err: Error | null) => {
            driver.off("connect", finish).off("error", failed).off("end", ended);
            if (err) driver.close();
            callback(err, driver);
        };
        driver.on("connect", finish).on("error", failed).on("end", ended);
    }

    protected closeActual(driver: TediousConnection) {
        const session = this.leases.get(driver);
        if (session) {
            this.leases.delete(driver);
            session.listener?.dispose();
            const owner = session.editor;
            if (owner?.key) {
                this.editors.delete(owner.key);
                // The first script can be between BEGIN and its last reply.
                // It isn't retained yet, and close can clear inTransaction.
                if (!owner.closed) {
                    const { lost, target } = MSSqlConnnection.lostTransactions(owner);
                    lost.add(target);
                }
            }
            session.dead = true;
            QueryRunner.retire(session);
        }
        driver.close();
    }

    private async checkout(script: boolean): Promise<SqlServerSession> {
        QueryRunner.ensureAvailable(this);
        const checkout = this.getConnection();
        const timeout = QueryRunner.timeoutMs() || this.config.options.connectTimeout;
        const entry = await withTimeout(checkout, timeout, "SQL Server checkout").catch(error => {
            void checkout.then(late => { if (late.actual) this.release(late); });
            throw error;
        });
        if (!entry.actual) throw this.unavailable();
        QueryRunner.ensureAvailable(this);
        const session = new SqlServerSession(entry.actual, entry, this, script);
        QueryRunner.bindLease(session, this);
        this.leases.set(entry.actual, session);
        return session;
    }

    private finish(session: SqlServerSession) {
        if (session.dead) return;
        session.dead = true;
        session.listener?.dispose();
        this.leases.delete(session.driver);
        if (session.driver.inTransaction) this.endConnnection(session.entry);
        else this.release(session.entry);
    }

    async withTransaction<T>(work: (tx: IConnection) => Promise<T>): Promise<T> {
        const session = await this.checkout(false);
        try {
            return await session.withTransaction(work);
        } finally {
            this.finish(session);
        }
    }

    async withScriptSession<T>(work: (session: IConnection) => Promise<T>, owner: ScriptOwner): Promise<T> {
        owner.signal.throwIfAborted();
        const { lost, target } = MSSqlConnnection.lostTransactions(owner);
        if (lost.delete(target)) {
            const error = new Error(l10n.t("The transaction connection was lost. This statement did not run. Verify your data before starting a new transaction."));
            QueryRunner.cancelQueuedScripts(owner, error);
            throw error;
        }
        const id = owner.key;
        const session = this.editors.get(id) ?? await this.checkout(true);
        try {
            owner.signal.throwIfAborted();
            QueryRunner.ensureAvailable(session);
            session.editor = owner;
            session.listener ??= owner.onClose?.(() => {
                this.editors.delete(id);
                session.editor = undefined;
                session.end();
            });
            return await work(session);
        } finally {
            // A user may inspect a failed statement and submit ROLLBACK separately.
            // Trust the server's transaction descriptor, never search the SQL text.
            if (id && !session.dead && session.driver.inTransaction) {
                this.editors.set(id, session);
                this.fill();
            } else if (!session.dead) {
                this.editors.delete(id);
                // A reset failure after SQL Server answered is cleanup only.
                session.editor = undefined;
                // USE, SET and temporary tables survive a SQL batch. No other
                // owner may borrow this socket before SQL Server resets it.
                try {
                    const reset = transactionReply(done => session.driver.reset(error => done(error ?? null)));
                    await withTimeout(QueryRunner.waitForReply(session, reset),
                        QueryRunner.timeoutMs() || this.config.options.requestTimeout, "SQL Server reset");
                    this.finish(session);
                } catch {
                    // Cleanup must not change a confirmed write or mask its error.
                    session.end();
                }
            }
        }
    }

    end() {
        super.end();
        this.editors.clear();
    }

    // There is no safe standalone transaction verb on an unleased pool.
    beginTransaction(done: (err: Error | null) => void) { done(new Error("Use withTransaction")); }
    async commit(): Promise<void> { throw new Error("Use withTransaction"); }
    async rollback(): Promise<void> { throw new Error("Use withTransaction"); }
}

class SqlServerSession extends IConnection {
    listener?: { dispose(): void };
    editor?: ScriptOwner;
    constructor(readonly driver: TediousConnection, readonly entry: IpoolConnection<TediousConnection>,
        private readonly pool: MSSqlConnnection, private readonly script: boolean) {
        super();
        this.connected = true;
    }

    query(sql: string, values?: unknown, callback?: queryCallback) {
        QueryRunner.ensureAvailable(this);
        const event = new EventEmitter();
        const done = callback ?? (typeof values === "function" ? values as queryCallback : undefined);
        execute(this.driver, sql, this.pool.dumpMode, this.script, event, done);
        return event;
    }

    connect(done: (err: Error | null) => void) { done(null); }
    beginTransaction(done: (err: Error | null) => void) {
        this.driver.beginTransaction(error => done(error ?? null));
    }
    commit() {
        return transactionReply(done => this.driver.commitTransaction(error => done(error ?? null)));
    }
    rollback() {
        return transactionReply(done => this.driver.rollbackTransaction(error => done(error ?? null)));
    }
    end() { this.pool.endConnnection(this.entry); }
}

function execute(connection: TediousConnection, sql: string, dumpMode: boolean, script: boolean,
    event: EventEmitter, callback?: queryCallback, release?: () => void) {
    const fields: Partial<FieldInfo>[][] = [];
    const datas: Row[][] = [];
    let tempDatas: Row[] = [];
    let columnCount = 0;
    const isDML = sql.match(/^\s*\b(insert|update|delete)\b/i)
    const request = new Request(sql, (err, rowCount) => {
        release?.();
        const multi = columnCount > 1;
        event.emit("end")
        if (callback) {
            if (err) {
                callback(err, null)
            } else if (isDML) {
                // the count of result sets was always zero here: an INSERT reported
                // "0 rows affected" no matter how many rows it wrote
                callback(null, { affectedRows: rowCount ?? datas.length })
            } else {
                if (multi) datas.push(tempDatas)
                // a multi statement batch reports one field list per result set,
                // which the query page reads as a list of lists
                callback(null, multi ? datas : tempDatas, (multi ? fields : fields[0] || []) as unknown as FieldInfo[])
            }
        }

    }).on('columnMetadata', (columns) => {
        columnCount++;
        let tempFields: Partial<FieldInfo>[] = []
        columns.forEach((column) => {
            tempFields.push({
                name: column.colName,
                orgTable: column.tableName
            })
        });
        fields.push(tempFields)
        if (columnCount > 1) {
            datas.push(tempDatas)
            tempDatas = []
        }
    }).on('row', columns => {
        let temp: Row = {};
        columns.forEach((column) => {
            temp[column.metadata.colName] = column.value
            if (column.value instanceof Date) {
                temp[column.metadata.colName] = dateFormat.asString("yyyy-MM-dd hh:mm:ss", column.value)
            }
            if (dumpMode) {
                temp[column.metadata.colName] = `'${temp[column.metadata.colName]}'`
            }
        });
        if (!callback) {
            event.emit("result", temp)
            return;
        }
        tempDatas.push(temp)
    })
    try {
        // sp_executesql wraps a statement in a procedure scope. SQL batches
        // let BEGIN TRAN and temporary tables survive the next editor statement.
        if (script) connection.execSqlBatch(request);
        else connection.execSql(request);
    } catch (error) {
        release?.();
        answerError(event, callback, error);
    }
}
