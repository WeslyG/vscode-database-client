import EventEmitter = require("events");
import { NoTransactionConnection, queryCallback } from "./connection";
import { ConnectionTarget } from "@/model/interface/nodeOptions";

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

interface FtpClientLike {
    connect(options: FtpClientOptions): void;
    on(event: "ready", listener: () => void): void;
    on(event: "error", listener: (err: Error) => void): void;
    on(event: "close", listener: () => void): void;
}

const FtpClient = require("@/model/ftp/lib/connection") as new () => FtpClientLike;

export class FTPConnection extends NoTransactionConnection {

    private client: FtpClientLike;
    constructor(private node: ConnectionTarget) {
        super("FTP")
        this.client = new FtpClient();
    }

    public getClient(): FtpClientLike {
        return this.client;
    }

    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback) {
        // FTP transfers files, it has no query language: the tree actions are the interface
        const error = new Error("FTP connection does not run queries; use the file tree instead.");
        if (callback instanceof Function) {
            callback(error);
            return;
        }
        if (values instanceof Function) {
            (values as queryCallback)(error);
            return;
        }
        throw error;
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
        client.on('ready', () => {
            this.connected = true;
            settle();
        });
        client.on('error', (err: Error) => settle(err));
        client.on('close', () => {
            this.connected = false;
            this.dead = true;
            settle(new Error("FTP server closed the connection."))
        })
        client.connect({
            host: this.node.host,
            port: this.node.port,
            user: this.node.user,
            password: this.node.password,
            encoding: this.node.encoding || "utf8",
            secure: false,
            connTimeout: this.node.connectTimeout||3000,
            pasvTimeout: this.node.requestTimeout
        });
    }
    end(): void {
    }
    isAlive(): boolean {
        // the server drops an idle session and the library never notices: the socket is gone,
        // and the next command would wait for a reply that cannot come
        const client = this.client as FtpClientLike & { connected?: boolean; _socket?: { destroyed?: boolean; writable?: boolean } };
        if (!client.connected || this.dead) {
            return false;
        }
        const socket = client._socket;
        return !!socket && !socket.destroyed && !!socket.writable;
    }

}
