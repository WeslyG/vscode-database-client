import { Node } from "@/model/interface/node";
import * as fs from "fs";
import * as mysql from "mysql2";
import { FieldInfo } from "@/common/typeDef";
import { IConnection, queryCallback } from "./connection";
import { dumpTypeCast } from './convert/mysqlTypeCast';

/**
 * mysql2 types do not know the local-infile stream hook, but the driver reads it
 * from the query options object.
 */
interface InfileQueryOptions extends mysql.QueryOptions {
    infileStreamFactory: (path: string) => fs.ReadStream;
}

export class MysqlConnection extends IConnection {
    private con: mysql.Connection;
    constructor(node: Node) {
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
        if (node.useSSL) {
            // null is the driver's "not set" for the certificate fields
            config.ssl = {
                rejectUnauthorized: node.sslVerify === true,
                ca: (node.caPath) ? fs.readFileSync(node.caPath) : null,
                cert: (node.clientCertPath) ? fs.readFileSync(node.clientCertPath) : null,
                key: (node.clientKeyPath) ? fs.readFileSync(node.clientKeyPath) : null,
                minVersion: 'TLSv1'
            } as unknown as mysql.ConnectionConfig["ssl"]
        }
        this.con = mysql.createConnection(config);
    }
    isAlive(): boolean {
        return !this.dead && (this.con.state == 'authenticated' || this.con.authorized)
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
    rollback(): void {
        this.con.rollback()
    }
    commit(): void {
        this.con.commit()
    }
    end(): void {
        this.dead = true;
        this.con.end()
    }

    bitToBoolean(buf: Buffer | null): boolean | null {
        return buf ? buf[0] == 1 : null;
    }

}
