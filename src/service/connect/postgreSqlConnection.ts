import * as vscode from "vscode";
import { Client, ClientConfig, QueryResult, types } from "pg";
import { parseScript } from "@/common/sqlStatements";
import { FieldInfo } from "@/common/typeDef";
import { CommitRejected, Row, StatementTransactionConnection, queryCallback } from "./connection";
import { EventEmitter } from "events";
import { Console } from "@/common/Console";
import { buildTlsOptions } from "./tls";
import { answerError } from "./connectSupport";
import { SqlNodeOptions } from "@/model/interface/nodeOptions";

function commitRolledBack(sql: string, response: QueryResult<Row> | QueryResult<Row>[]): boolean {
    const results = Array.isArray(response) ? response : [response];
    if (!results.some(result => result.command === "ROLLBACK")) return false;
    // pg returns a result per nonempty statement. Skip even nested leading
    // comments and don't confuse an explicit ROLLBACK with a rejected COMMIT.
    const { statements } = parseScript(sql, "PostgreSQL");
    return results.some((result, index) => result.command === "ROLLBACK" &&
        statements[index] && /^(?:COMMIT|END)\b/i.test(sql.slice(statements[index].code)));
}

// A RETURNING grid already has every row. Paging, sorting or exporting
// by re-executing its SQL would repeat the write. A data-modifying CTE
// can report SELECT, so err on the safe side for ambiguous WITH queries.
function isSnapshot(res: QueryResult<Row>, sql: string): boolean {
    if (!res.fields.length || res.command === "SHOW") return false;
    return res.command !== "SELECT" || (/\bWITH\b/i.test(sql) && /\b(INSERT|UPDATE|DELETE|MERGE)\b/i.test(sql));
}

/**
 * https://www.npmjs.com/package/pg
 */
export class PostgreSqlConnection extends StatementTransactionConnection {
    private client: Client;
    constructor(node: SqlNodeOptions) {
        super()
        let config = {
            host: node.host, port: node.port,
            user: node.user, password: node.password,
            database: node.database,
            connectionTimeoutMillis: node.connectTimeout || 5000,
            statement_timeout: node.requestTimeout || 10000,
        } as ClientConfig;
        const tlsOptions = buildTlsOptions(node);
        if (tlsOptions) {
            // pg passes the ssl options straight to tls.connect
            config.ssl = tlsOptions as unknown as ClientConfig["ssl"];
        }
        this.client = this.createClient(config);

    }
    protected createClient(config: ClientConfig): Client {
        return new Client(config);
    }

    isAlive(): boolean {
        // pg keeps its connection state on private fields
        const temp = this.client as unknown as { _connected?: boolean; _ending?: boolean; _queryable?: boolean };
        return !this.dead && !!temp._connected && !temp._ending && !!temp._queryable;
    }
    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: unknown, callback?: queryCallback): void;
    query(sql: string, values?: unknown, callback?: queryCallback) {

        if (!callback && values instanceof Function) {
            callback = values as queryCallback;
            values = undefined;
        }
        const event = new EventEmitter()
        // Bind values were previously accepted and then dropped, so every caller was
        // silently forced back onto string interpolation. Passing them switches pg to
        // the extended protocol, which allows only one statement per call -- callers
        // must send edit statements individually.
        const params = Array.isArray(values) ? values : undefined;
        const handler = (err: Error | null, res: QueryResult<Row> | QueryResult<Row>[]) => {
            if (err) {
                // A failing statement used to be reported twice: through the callback and
                // through an "error" event nobody had subscribed to, and an EventEmitter
                // without an error listener throws - one typo in a query took the whole
                // extension host down. It also closed the connection, so every statement
                // after the first mistake failed with "Client was closed and is not
                // queryable". A bad statement is not a dead connection: report it once and
                // keep the client.
                answerError(event, callback, err, (failure) => Console.reportError(failure, "Query failed"))
            } else if (commitRolledBack(sql, res)) {
                // PostgreSQL answers COMMIT on an aborted transaction with ROLLBACK.
                answerError(event, callback, new CommitRejected(vscode.l10n.t("PostgreSQL rolled back the transaction.")));
            } else if (!callback) {
                const result = res as QueryResult<Row>;
                if (result.rows.length == 0) {
                    event.emit("end")
                }
                for (let i = 1; i <= result.rows.length; i++) {
                    const row = result.rows[i - 1];
                    event.emit("result", this.convertToDump(row), result.rows.length == i)
                }
            } else {
                if (res instanceof Array) {
                    callback(null, res.map(row => this.adaptResult(row)), res.map(row => row.fields) as unknown as FieldInfo[],
                        undefined, res.some(result => isSnapshot(result, sql)));
                } else {
                    const snapshot = isSnapshot(res, sql);
                    callback(null, this.adaptResult(res), res.fields as unknown as FieldInfo[],
                        snapshot ? res.rowCount ?? res.rows.length : undefined, snapshot);
                }
            }
        };
        if (params) {
            this.client.query(sql, params, handler)
        } else {
            this.client.query(sql, handler)
        }
        return event;
    }
    
    adaptResult(res: QueryResult<Row>) {
        // Even a write matching no rows has a RowDescription with RETURNING.
        if (res.fields.length || res.command === "SELECT" || res.command === "SHOW") {
            return res.rows;
        }
        return { affectedRows: res.rowCount };
    }

    connect(callback: (err: Error | null) => void): void {
        this.client.connect((err: Error | undefined) => {
            callback(err ?? null)
            if (!err) {
                // bound: the client calls these with no receiver, and an unbound method read
                // this.client off the client object instead of the connection
                this.client.on("error", () => this.end())
                this.client.on("end", () => this.end())
            }
        })
    }
    end(): void {
        this.dead = true;
        // closing an already closed client throws; the panel closes a connection that a
        // failed statement may have closed first
        this.client?.end()
    }



}

enum TypeId {
    BOOL = 16,
    BYTEA = 17,
    CHAR = 18,
    INT8 = 20,
    INT2 = 21,
    INT4 = 23,
    REGPROC = 24,
    TEXT = 25,
    OID = 26,
    TID = 27,
    XID = 28,
    CID = 29,
    JSON = 114,
    XML = 142,
    PG_NODE_TREE = 194,
    SMGR = 210,
    PATH = 602,
    POLYGON = 604,
    CIDR = 650,
    FLOAT4 = 700,
    FLOAT8 = 701,
    ABSTIME = 702,
    RELTIME = 703,
    TINTERVAL = 704,
    CIRCLE = 718,
    MACADDR8 = 774,
    MONEY = 790,
    MACADDR = 829,
    INET = 869,
    ACLITEM = 1033,
    BPCHAR = 1042,
    VARCHAR = 1043,
    DATE = 1082,
    TIME = 1083,
    TIMESTAMP = 1114,
    TIMESTAMPTZ = 1184,
    INTERVAL = 1186,
    TIMETZ = 1266,
    BIT = 1560,
    VARBIT = 1562,
    NUMERIC = 1700,
    REFCURSOR = 1790,
    REGPROCEDURE = 2202,
    REGOPER = 2203,
    REGOPERATOR = 2204,
    REGCLASS = 2205,
    REGTYPE = 2206,
    UUID = 2950,
    TXID_SNAPSHOT = 2970,
    PG_LSN = 3220,
    PG_NDISTINCT = 3361,
    PG_DEPENDENCIES = 3402,
    TSVECTOR = 3614,
    TSQUERY = 3615,
    GTSVECTOR = 3642,
    REGCONFIG = 3734,
    REGDICTIONARY = 3769,
    JSONB = 3802,
    REGNAMESPACE = 4089,
    REGROLE = 4096
}

types.setTypeParser(TypeId.TIMESTAMP, (val) => val)
types.setTypeParser(TypeId.TIMESTAMPTZ, (val) => val)
types.setTypeParser(TypeId.DATE, (val) => val)
types.setTypeParser(TypeId.JSON, (val) => val)
