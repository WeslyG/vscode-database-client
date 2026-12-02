import EventEmitter = require("events");
import { Console } from "@/common/Console";
import { ConnectionTarget } from "@/model/interface/nodeOptions";
import * as Client from "@/model/ftp/lib/connection";
import { queryCallback } from "./connection";
import { TransportConnection } from "./transportConnection";

const FtpClient = require("@/model/ftp/lib/connection") as new () => Client.FtpClient;

/**
 * How long the greeting and the login may take. A real server answers in milliseconds; this is
 * the bound for one that accepts the socket and then says nothing.
 */
export const FTP_GREETING_TIMEOUT_MS = 8000;

export class FTPConnection extends TransportConnection {

    private client: Client.FtpClient;

    constructor(private node: ConnectionTarget) {
        super("FTP", FTP_GREETING_TIMEOUT_MS);
        this.client = new FtpClient();
        // attached once, not per attempt: a reconnect used to add another listener every time
        const client = this.client;
        client.on("ready", () => this.reportLogin(null));
        client.on("error", (error: Error) => {
            Console.info(`ftp ${this.target()}: ${error.message}`);
            this.reportLogin(error);
        });
        client.on("close", () => {
            const wasConnected = this.connected;
            this.dropSession(wasConnected ? "the server dropped the connection" : "closed before the login finished");
            this.reportLogin(new Error("FTP server closed the connection."));
        });
    }

    public target(): string {
        return `${this.node.user || "anonymous"}@${this.node.host}:${this.node.port}`;
    }

    protected describeLogin(): Record<string, unknown> {
        return { host: this.node.host, port: this.node.port, user: this.node.user, encoding: this.node.encoding || "utf8" };
    }

    /** The library reports the login through its events, which call `reportLogin`. */
    protected login(_report: (error: Error | null) => void): void {
        this.client.connect({
            host: this.node.host,
            port: this.node.port,
            user: this.node.user,
            password: this.node.password,
            encoding: this.node.encoding || "utf8",
            secure: false,
            connTimeout: this.node.connectTimeout || 3000,
            pasvTimeout: this.node.requestTimeout,
        });
    }

    protected clientAlive(): boolean {
        const socket = this.client._socket;
        return !!this.client.connected && !!socket && !socket.destroyed && !!socket.writable;
    }

    protected destroyClient(): void {
        this.client._socket?.destroy();
    }

    protected closeClient(): void {
        if (typeof this.client.destroy === "function") {
            this.client.destroy();
        } else {
            this.client.end();
        }
    }

    public getClient(): Client.FtpClient {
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
}
