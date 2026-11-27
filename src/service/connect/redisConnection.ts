import { Node } from "@/model/interface/node";
import { IConnection, queryCallback } from "./connection";
import * as fs from "fs";
import IoRedis from "ioredis";
import { Console } from "../../common/Console";

/**
 * @types/ioredis declares only the promise form of send_command, while the driver
 * also accepts a trailing callback.
 */
interface RedisCommandSender {
    send_command(command: string, args: string[], callback?: queryCallback): unknown;
}

export class RedisConnection extends IConnection {
    private conneted!: boolean;
    private client: IoRedis.Redis;
    constructor(node: Node) {
        super()
        let config = {
            port: node.port,
            host: node.host,
            password: node.password,
            connectTimeout: node.connectTimeout || 5000,
            db: node.database == null ? undefined : Number(node.database),
            family: 4,
        }as IoRedis.RedisOptions;
        if(node.useSSL){
            config.tls={
                rejectUnauthorized: false,
                ca: (node.caPath) ? fs.readFileSync(node.caPath) : undefined,
                cert: ( node.clientCertPath) ? fs.readFileSync(node.clientCertPath) : undefined,
                key: ( node.clientKeyPath) ? fs.readFileSync(node.clientKeyPath) : undefined,
                minVersion: 'TLSv1'
            }
        }
        this.client = new IoRedis(config);
    }
    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: unknown, callback?: queryCallback): void;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        const param: string[] = sql.replace(/ +/g, " ").split(' ')
        const command = param.shift() ?? ""
        const sender = this.client as unknown as RedisCommandSender
        sender.send_command(command, param, callback)
    }
    run(callback: (client: IoRedis.Redis) => void) {

        callback(this.client)
    }

    connect(callback: (err: Error | null) => void): void {
        Console.log('start connect redis')
        let timeout = true;
        setTimeout(() => {
            if (timeout) {
                timeout = false;
                callback(new Error("Connect to redis server time out."))
            }
        }, 5000);
        this.client.ping((err) => {
            if (timeout) {
                this.conneted = true;
                timeout = false;
                callback(err)
            }
        })
    }
    beginTransaction(callback: (err: Error | null) => void): void {
    }
    rollback(): void {
    }
    commit(): void {
    }
    end(): void {
    }
    isAlive(): boolean {
        return this.conneted;
    }

}
