import EventEmitter = require("events");
import { NoTransactionConnection, queryCallback } from "./connection";
import { ConnectionTarget } from "@/model/interface/nodeOptions";
import { Console } from "@/common/Console";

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

/**
 * How long the greeting and the login may take. A real server answers in milliseconds; this is
 * the bound for one that accepts the socket and then says nothing.
 */
export const FTP_GREETING_TIMEOUT_MS = 8000;

export class FTPConnection extends NoTransactionConnection {

    private client: FtpClientLike;
    /** A connect in flight: the library answers through events, not a promise. */
    private pending: ((error: Error | null) => void) | undefined;
    private watchdog: NodeJS.Timeout | undefined;
    /** Commands waiting on the server: a dropped socket has to wake them at once. */
    private listeners = new Set<() => void>();

    constructor(private node: ConnectionTarget) {
        super("FTP")
        this.client = new FtpClient();
        // attached once, not per attempt: a reconnect used to add another listener every time
        const client = this.client as FtpClientLike & { connected?: boolean };
        client.on("ready", () => {
            this.connected = true;
            this.dead = false;
            Console.info(`ftp ready ${this.describe()}`);
            this.settle();
        });
        client.on("error", (error: Error) => {
            Console.info(`ftp error ${this.describe()}: ${error.message}`);
            this.settle(error);
        });
        client.on("close", () => {
            const wasConnected = this.connected;
            this.connected = false;
            this.dead = true;
            if (wasConnected) {
                Console.info(`ftp closed ${this.describe()}: the server dropped the connection`);
            }
            // a command in flight will never be answered: waiting for its own timeout meant a
            // transfer that died halfway froze the bar for the whole transfer timeout
            for (const listener of [...this.listeners]) {
                listener();
            }
            this.settle(new Error("FTP server closed the connection."));
        });
    }

    /**
     * Tells a command in flight that the socket is gone. Returns the way to stop listening,
     * which every settled command does, so the set does not grow.
     */
    public onClose(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** "user@host:port" without the password, for a log line. */
    private describe(): string {
        return `${this.node.user || "anonymous"}@${this.node.host}:${this.node.port}`;
    }

    private settle(error?: Error): void {
        clearTimeout(this.watchdog);
        this.watchdog = undefined;
        const callback = this.pending;
        this.pending = undefined;
        callback?.(error || null);
    }

    /**
     * Marks the session unusable and drops the socket.
     *
     * A command that never got an answer leaves the library's queue holding it: without this
     * every later command waits for the same timeout again, so one dead socket turned into a
     * row where every click froze for half a minute.
     */
    public markDead(): void {
        this.dead = true;
        this.connected = false;
        const client = this.client as FtpClientLike & { _socket?: { destroy(): void } };
        try {
            client._socket?.destroy();
        } catch (_error) {
            // already gone
        }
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
        if (this.connected && this.isAlive()) {
            callback(null);
            return;
        }
        // the server can drop the socket before the handshake finishes, and a close
        // without a callback left the caller waiting forever
        this.pending = callback;
        const span = Console.span(`ftp connect ${this.describe()}`);
        Console.detail("ftp connect", { host: this.node.host, port: this.node.port, user: this.node.user, encoding: this.node.encoding || "utf8" });
        const finished = this.pending;
        this.pending = (error) => {
            if (error) {
                span.failed(error);
            } else {
                span.done();
            }
            finished?.(error);
        };
        // the library's own connTimeout stops at the TCP connect, so a server that accepts the
        // socket and then never sends its greeting left the row spinning forever; the login
        // as a whole is bounded here
        const loginTimeout = Math.max(FTP_GREETING_TIMEOUT_MS, (this.node.connectTimeout || 3000) * 2);
        this.watchdog = setTimeout(() => {
            this.markDead();
            this.settle(new Error(`FTP ${this.describe()} did not finish the login within ${Math.round(loginTimeout / 1000)} s.`));
        }, loginTimeout);
        this.client.connect({
            host: this.node.host,
            port: this.node.port,
            user: this.node.user,
            password: this.node.password,
            encoding: this.node.encoding || "utf8",
            secure: false,
            connTimeout: this.node.connectTimeout || 3000,
            pasvTimeout: this.node.requestTimeout
        });
    }
    end(): void {
        this.connected = false;
        this.dead = true;
        const client = this.client as FtpClientLike & { end?: () => void; destroy?: () => void };
        try {
            // a row the user closed must not keep a socket: end() used to do nothing at all
            if (typeof client.destroy === "function") {
                client.destroy();
            } else {
                client.end?.();
            }
        } catch (_error) {
            // already gone
        }
        Console.info(`ftp closed ${this.describe()}`);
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
