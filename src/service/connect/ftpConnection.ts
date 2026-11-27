import { Node } from "@/model/interface/node";
import EventEmitter = require("events");
import { IConnection, queryCallback } from "./connection";

/**
 * src/model/ftp/lib/connection.js ships without declarations, so the surface used
 * by this connection is declared here.
 */
interface FtpClientOptions {
    host: string;
    port: number;
    user: string;
    password?: string;
    encoding: string;
    secure: boolean;
    connTimeout: number;
    pasvTimeout?: number;
}

export interface FtpClientLike {
    connect(options: FtpClientOptions): void;
    on(event: "ready", listener: () => void): void;
    on(event: "error", listener: (err: Error) => void): void;
    on(event: "close", listener: () => void): void;
}

const FtpClient = require("@/model/ftp/lib/connection") as new () => FtpClientLike;

export class FTPConnection extends IConnection {

    private client: FtpClientLike;
    constructor(private node: Node) {
        super()
        this.client = new FtpClient();
    }

    public getClient(): FtpClientLike {
        return this.client;
    }

    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        throw new Error("Method not implemented.");
    }
    connect(callback: (err: Error | null) => void): void {
        const client = this.client;
        // the server can drop the socket before the handshake finishes, and a close
        // without a callback left the caller waiting forever
        let settled = false;
        const settle = (err?: Error) => {
            if (settled) return;
            settled = true;
            callback(err || null);
        };
        client.on('ready', () => settle());
        client.on('error', (err: Error) => settle(err));
        client.on('close', () => {
            this.dead = true;
            settle(new Error("FTP server closed the connection."))
        })
        client.connect({
            host: this.node.host,
            port: this.node.port,
            user: this.node.user,
            password: this.node.password,
            encoding:this.node.encoding,
            secure: false,
            connTimeout: this.node.connectTimeout||3000,
            pasvTimeout: this.node.requestTimeout
        });
    }
    beginTransaction(callback: (err: Error | null) => void): void {
        throw new Error("Method not implemented.");
    }
    rollback(): void {
        throw new Error("Method not implemented.");
    }
    commit(): void {
        throw new Error("Method not implemented.");
    }
    end(): void {
    }
    isAlive(): boolean {
        return true;
    }

}
