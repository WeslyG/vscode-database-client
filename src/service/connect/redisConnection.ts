import { Node } from "@/model/interface/node";
import { NoTransactionConnection, queryCallback } from "./connection";
import * as fs from "fs";
import Redis from "ioredis";
import type { RedisOptions } from "ioredis";
import { Console } from "../../common/Console";

/**
 * The part of ioredis this connector uses for arbitrary commands: `call` takes the
 * command name and then one argument per parameter.
 */
interface RedisCommandSender {
    call(command: string, ...args: string[]): Promise<unknown>;
}

export class RedisConnection extends NoTransactionConnection {
    private client: Redis;
    constructor(node: Node) {
        super("Redis")
        let config = {
            port: node.port,
            host: node.host,
            // Redis 6 and later authenticate as an ACL user: with only a password the
            // server answers as "default", so a user restricted to reads was able to write
            username: node.user || undefined,
            password: node.password,
            connectTimeout: node.connectTimeout || 5000,
            db: node.database == null ? undefined : Number(node.database),
            family: 4,
        } as RedisOptions;
        if(node.useSSL){
            config.tls={
                rejectUnauthorized: false,
                ca: (node.caPath) ? fs.readFileSync(node.caPath) : undefined,
                cert: ( node.clientCertPath) ? fs.readFileSync(node.clientCertPath) : undefined,
                key: ( node.clientKeyPath) ? fs.readFileSync(node.clientKeyPath) : undefined,
                minVersion: 'TLSv1'
            }
        }
        this.client = new Redis(config);
    }
    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: unknown, callback?: queryCallback): void;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        if (!callback && typeof values === "function") {
            callback = values as queryCallback;
        }
        const param = sql.trim().replace(/\s+/g, " ").split(" ")
        const command = param.shift() ?? ""
        const sender = this.client as unknown as RedisCommandSender
        // ioredis takes the arguments spread, not as an array: passing an array sent
        // one stringified argument per command, so SET key value reached the server
        // as SET key value "" and failed with a syntax error.
        sender.call(command, ...param).then(
            (result) => callback?.(null, RedisConnection.asRows(result)),
            (error: Error) => {
                if (callback) {
                    callback(error);
                } else {
                    Console.log(`Redis command failed: ${command} ${error.message}`);
                }
            }
        )
    }
    run(callback: (client: Redis) => void) {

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
        // ioredis 6 dropped the callback form: ping() is a promise now
        this.client.ping().then(
            () => {
                if (timeout) {
                    this.connected = true;
                    timeout = false;
                    callback(null)
                }
            },
            (err: Error) => {
                if (timeout) {
                    timeout = false;
                    callback(err)
                }
            }
        )
    }
    /**
     * The result grid draws rows of named cells, while Redis answers with whatever the
     * command returns: a scalar (GET), an object (HGETALL) or a list (KEYS, LRANGE).
     */
    private static asRows(result: unknown): Array<Record<string, unknown>> {
        if (Array.isArray(result)) {
            return result.map((item) => (item && typeof item === "object" && !Array.isArray(item)
                ? item as Record<string, unknown>
                : { value: item }));
        }
        if (result && typeof result === "object") {
            return [result as Record<string, unknown>];
        }
        return [{ value: result }];
    }

    end(): void {
        // the driver holds the socket open, so a closed connection has to say so
        this.connected = false;
        this.client?.quit().catch(() => {
            // already gone; nothing to report
        });
    }

}
