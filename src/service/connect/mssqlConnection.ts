
import { EventEmitter } from "events"
import { FieldInfo } from "@/common/typeDef"
import { Row, queryCallback } from "./connection"
import { ConnectionPool } from "./pool/connectionPool"
import * as dateFormat from 'date-format';
import { answerError } from "./connectSupport";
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
    execSql(request: TediousRequest): void;
    beginTransaction(callback: (err?: Error | null) => void): void;
    rollbackTransaction(callback: () => void): void;
    commitTransaction(callback: () => void): void;
    end(): void;
}

interface ConnectionConfig {
    server: string;
    options: {
        port?: number;
        instanceName?: string;
        useUTC: boolean;
        trustServerCertificate: boolean;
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
        this.config = {
            server: node.host,
            options: {
                port: node.instanceName?undefined:parseInt(String(node.port)),
                instanceName: node.instanceName,
                useUTC: false,
                trustServerCertificate: true,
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
    /** The pool drops a torn-down socket; without that check the flag stayed true. */
    isAlive(): boolean {
        return !this.dead && this.hasConnection();
    }

    /** One statement through the pool: it also proves the pool can hand a connection out. */
    async probe(): Promise<boolean> {
        if (!this.hasConnection()) {
            return false;
        }
        return new Promise<boolean>((resolve) => {
            this.query("SELECT 1", (error) => resolve(!error));
        });
    }

    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: unknown, callback?: queryCallback): void;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
        }
        let fields: Partial<FieldInfo>[][] = [];
        let datas: Row[][] = [];

        const event = new EventEmitter()

        this.getConnection(poolConnection => {

            let tempDatas: Row[] = [];
            let columnCount = 0;
            // the pool hands back an entry with no driver connection when every attempt
            // failed; the reason is on the pool, and a TypeError here would hide it
            const connection = poolConnection.actual as TediousConnection;
            if (!connection) {
                answerError(event, callback, this.lastError || new Error("SqlServer connection is not available."));
                return;
            }

            const isDML = sql.match(/^\s*\b(insert|update|delete)\b/i)
            connection.execSql(new Request(sql, (err, rowCount) => {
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
                this.release(poolConnection)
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
                    if (this.dumpMode) {
                        temp[column.metadata.colName] = `'${temp[column.metadata.colName]}'`
                    }
                });
                if (!callback) {
                    event.emit("result", temp)
                    return;
                }
                tempDatas.push(temp)
            }))

        })
        return event;
    }
    connect(callback: (err: Error | null) => void): void {
        try {
            const con = new Connection(this.config)
            con.on("connect", err => {
                callback(err)
                if (!err) {
                    this.fill()
                }
            }).on("error", err => {
                callback(err)
            })
        } catch (error) {
            callback(error instanceof Error ? error : new Error(String(error)))
        }
    }

    protected newConnection(callback: (err: Error, connection: TediousConnection) => void): void {
        const connection = new Connection(this.config)
        connection.on("connect", err => {
            callback(err, connection)
        })
    }
    async beginTransaction(callback: (err: Error | null) => void) {
        const connection = await this.getConnection();
        (connection.actual as TediousConnection).beginTransaction((err) => {
            callback(err ?? null)
            this.release(connection)
        })
    }
    async rollback() {
        const connection = await this.getConnection();
        (connection.actual as TediousConnection).rollbackTransaction(() => {
            this.release(connection)
        })
    }
    async commit() {
        const connection = await this.getConnection();
        (connection.actual as TediousConnection).commitTransaction(() => {
            this.release(connection)
        })
    }
}
