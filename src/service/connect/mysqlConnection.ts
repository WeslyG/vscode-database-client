import * as fs from "fs";
import { EventEmitter } from "events";
import * as mysql from "mysql2";
import { FieldInfo } from "@/common/typeDef";
import { IConnection, queryCallback, transactionReply } from "./connection";
import { dumpTypeCast } from './convert/mysqlTypeCast';
import { buildTlsOptions } from "./tls";
import { SqlNodeOptions } from "@/model/interface/nodeOptions";

/**
 * mysql2 types do not know the local-infile stream hook, but the driver reads it
 * from the query options object.
 */
interface InfileQueryOptions extends mysql.QueryOptions {
    infileStreamFactory: (path: string) => fs.ReadStream;
}

export class MysqlConnection extends IConnection {
    private con: mysql.Connection;
    constructor(node: SqlNodeOptions) {
        super()
        let config = {
            host: node.host, port: node.port, user: node.user, password: node.password, database: node.database,
            timezone: node.timezone,
            multipleStatements: true, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
            connectTimeout: node.connectTimeout || 5000,
            typeCast: (field, next) => {
                if (this.dumpMode) return dumpTypeCast(field as mysql.TypecastField)
                const buf = field.buffer();
                if (field.type == 'BIT') {
                    return this.bitToBoolean(buf)
                }
                return buf?.toString();
            }
        } as mysql.ConnectionConfig;
        const tlsOptions = buildTlsOptions(node);
        if (tlsOptions) {
            // mysql2 checks the host name separately from the certificate chain.
            config.ssl = { ...tlsOptions, verifyIdentity: tlsOptions.rejectUnauthorized } as mysql.ConnectionConfig["ssl"];
        }
        this.con = mysql.createConnection(config);
    }
    isAlive(): boolean {
        // `authorized` is undefined on a connection that never logged in, and && would pass that
        // undefined out of a method declared to return a boolean
        return !this.dead && (this.con.state == 'authenticated' || !!this.con.authorized)
    }
    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: unknown, callback?: queryCallback): void;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        const options: InfileQueryOptions = {
            sql,
            infileStreamFactory: (path: string) => fs.createReadStream(path),
        };
        // mysql2 declares its own FieldInfo, so the callback is adapted here
        return this.con.query(options, values, (err, results, fields) => callback?.(err, results, fields as unknown as FieldInfo[]))
    }
    /**
     * No callback: mysql2 collects rows into a result set when one is given, and then the
     * per-row events never fire. A dump needs the rows as they come, not the array.
     */
    streamQuery(sql: string): EventEmitter {
        return this.con.query(sql) as unknown as EventEmitter;
    }

    connect(callback: (err: Error | null) => void): void {
        this.con.connect(callback)
        this.con.on("error", () => {
            this.dead = true;
        })
        this.con.on("end", () => {
            this.dead = true;
        })
    }
    beginTransaction(callback: (err: Error | null) => void): void {
        this.con.beginTransaction(callback)
    }
    rollback(): Promise<void> {
        return transactionReply(done => this.con.rollback(done));
    }
    commit(): Promise<void> {
        return transactionReply(done => this.con.commit(done));
    }
    end(): void {
        this.dead = true;
        this.con.end()
    }

    bitToBoolean(buf: Buffer | null): boolean | null {
        return buf ? buf[0] == 1 : null;
    }

}
