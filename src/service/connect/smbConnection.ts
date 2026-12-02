import EventEmitter = require("events");
import * as crypto from "crypto";
import { NoTransactionConnection, queryCallback } from "./connection";
import { SmbNodeOptions } from "@/model/interface/nodeOptions";
import { Console } from "@/common/Console";

/**
 * SMB2, over the Samba share protocol.
 *
 * The client is `v9u-smb2`, a maintained fork of the old `smb2` package: it speaks NTLMv2
 * and has streams, which the original does not. NTLM still needs MD4, and OpenSSL 3 - what
 * node ships since 17 - moved MD4 out of the default provider, so `crypto.createHash("md4")`
 * throws ERR_OSSL_EVP_UNSUPPORTED and every login fails before a single byte is sent. A
 * pure-JS MD4 is installed for that one algorithm below; everything else keeps using node's
 * crypto.
 */

interface SmbStats {
    size: number;
    birthtime: Date;
    atime: Date;
    mtime: Date;
    ctime: Date;
    isDirectory(): boolean;
}

export interface SmbEntry extends SmbStats {
    name: string;
}

interface SmbReadStream extends NodeJS.ReadableStream {
    fileSize?: number;
}

type SmbWriteStream = NodeJS.WritableStream;

export interface SmbClientLike {
    readdir(path: string, options: { stats: boolean }, cb: (err: Error | null, entries?: SmbEntry[]) => void): void;
    readdir(path: string, cb: (err: Error | null, names?: string[]) => void): void;
    readFile(path: string, cb: (err: Error | null, data?: Buffer) => void): void;
    writeFile(path: string, data: string | Buffer, cb: (err: Error | null) => void): void;
    createReadStream(path: string, options: { start?: number; end?: number }, cb: (err: Error | null, stream?: SmbReadStream) => void): void;
    createWriteStream(path: string, options: { flags?: string }, cb: (err: Error | null, stream?: SmbWriteStream) => void): void;
    createWriteStream(path: string, cb: (err: Error | null, stream?: SmbWriteStream) => void): void;
    mkdir(path: string, cb: (err: Error | null) => void): void;
    rename(oldPath: string, newPath: string, options: { replace?: boolean }, cb: (err: Error | null) => void): void;
    rmdir(path: string, cb: (err: Error | null) => void): void;
    unlink(path: string, cb: (err: Error | null) => void): void;
    exists(path: string, cb: (err: Error | null, exists?: boolean) => void): void;
    stat(path: string, cb: (err: Error | null, stats?: SmbStats) => void): void;
    disconnect(): void;
}

let md4Installed = false;

/**
 * Teaches node's crypto the one hash OpenSSL 3 no longer provides. NTLMv2 hashes the
 * password with MD4; without this every SMB login dies with ERR_OSSL_EVP_UNSUPPORTED, which
 * says nothing about the actual problem.
 */
export function installMd4Fallback(): void {
    if (md4Installed) {
        return;
    }
    md4Installed = true;
    const md4 = require("js-md4") as { create(): { update(data: Buffer | string): void; digest(): number[] } };
    // the real module object, not the ES import wrapper: `import * as crypto` compiles to a
    // getter copy, and assigning to it left the library calling the untouched function
    const nodeCrypto = require("crypto") as typeof crypto;
    const original = nodeCrypto.createHash;
    nodeCrypto.createHash = function patchedCreateHash(
        algorithm: string,
        options?: crypto.HashOptions,
    ): crypto.Hash {
        if (String(algorithm).toLowerCase() === "md4") {
            const hash = md4.create();
            const wrapper = {
                update(data: Buffer | string) {
                    hash.update(data);
                    return wrapper;
                },
                digest(encoding?: crypto.BinaryToTextEncoding) {
                    const bytes = Buffer.from(hash.digest());
                    return encoding ? bytes.toString(encoding) : bytes;
                },
            };
            return wrapper as unknown as crypto.Hash;
        }
        return original.call(nodeCrypto, algorithm, options);
    } as typeof crypto.createHash;
}

/**
 * `host:445` as the client wants it: a UNC path. The share is the connection's "database"
 * field, the way a keyspace is Cassandra's.
 */
export function sharePathOf(node: SmbNodeOptions): string {
    const host = String(node.host || "127.0.0.1").trim();
    const share = String(node.database || "").trim().replace(/^[\\/]+|[\\/]+$/g, "");
    return `\\\\${host}\\${share}`;
}

/**
 * The client addresses paths without a leading separator: the root of the share is "", and
 * everything else is "dir" or "dir/file". A leading slash is what a person types, so it is
 * removed here instead of failing the request.
 */
export function normalizeSmbPath(path: string): string {
    return String(path || "")
        .replace(/\\/g, "/")
        .replace(/^\/+|\/+$/g, "")
        .replace(/\/{2,}/g, "/");
}

/** "dir/file" under "dir" is "dir/file", not "dir/dir/file". */
export function joinSmbPath(parentPath: string, name: string): string {
    const parent = normalizeSmbPath(parentPath);
    const child = normalizeSmbPath(name);
    if (!child) {
        return parent;
    }
    return parent ? `${parent}/${child}` : child;
}

/**
 * The library's own `unlink` opens the file with a broad access mask - DELETE, WRITE_DAC,
 * FILE_DELETE_CHILD and more - and Samba answers STATUS_ACCESS_DENIED for any existing file,
 * so nothing could be deleted. SMB2 only asks for DELETE on the handle and then sets
 * FileDispositionInformation, which the server does honour. The client's unlink stays as the
 * fallback, for a server that wants the broad mask.
 */
export function removeSmbFile(client: SmbClientLike, filePath: string): Promise<void> {
    const DELETE = 0x00010000;
    const FILE_READ_ATTRIBUTES = 0x80;
    const SYNCHRONIZE = 0x00100000;
    let forge: { request(command: string, params: Record<string, unknown>, connection: unknown, cb: (error: Error | null, data?: unknown) => void): void };
    let BigIntCtor: new (size: number, value?: number) => { toBuffer(): Buffer };
    try {
        forge = require("v9u-smb2/lib/tools/smb2-forge");
        BigIntCtor = require("v9u-smb2/lib/tools/bigint");
    } catch (_error) {
        return new Promise<void>((resolve, reject) => {
            client.unlink(filePath, (error) => (error ? reject(error) : resolve()));
        });
    }
    return new Promise<void>((resolve, reject) => {
        forge.request("open", { path: filePath, desiredAccess: DELETE | FILE_READ_ATTRIBUTES | SYNCHRONIZE }, client, (openError, file) => {
            if (openError || !file) {
                reject(openError || new Error(`SMB could not open ${filePath}.`));
                return;
            }
            const handle = file as { FileId: unknown };
            forge.request("set_info", {
                FileId: handle.FileId,
                FileInfoClass: "FileDispositionInformation",
                Buffer: new BigIntCtor(1, 1).toBuffer(),
            }, client, (infoError) => {
                forge.request("close", handle, client, (closeError) => {
                    if (infoError) {
                        reject(infoError);
                        return;
                    }
                    if (closeError) {
                        reject(closeError);
                        return;
                    }
                    resolve();
                });
            });
        });
    });
}

export function createSmbOptions(node: SmbNodeOptions): Record<string, unknown> {
    return {
        share: sharePathOf(node),
        domain: node.domain || "WORKGROUP",
        username: node.user || "",
        password: node.password || "",
        port: node.port || 445,
        // keep the session open between tree clicks instead of re-authenticating each time
        autoCloseTimeout: 0,
        // the client's own retry loop would hide a wrong password behind five slow attempts
        maxRetries: 1,
    };
}

/**
 * How long a login may take. The library has no timeout of its own: a server that accepts the
 * socket and then says nothing left the row spinning forever.
 */
export const SMB_CONNECT_TIMEOUT_MS = 10000;

export class SmbConnection extends NoTransactionConnection {
    private client: SmbClientLike;
    /** Commands waiting on the server: a socket that dies has to wake them at once. */
    private listeners = new Set<() => void>();
    private watchdog: NodeJS.Timeout | undefined;
    /** The socket the current client is bound to, so its close is seen exactly once. */
    private boundSocket: unknown;

    constructor(private node: SmbNodeOptions) {
        super("SMB");
        installMd4Fallback();
        this.client = this.newClient();
    }

    private newClient(): SmbClientLike {
        const Smb2Client = require("v9u-smb2") as new (options: Record<string, unknown>) => SmbClientLike;
        return new Smb2Client(createSmbOptions(this.node));
    }

    public getClient(): SmbClientLike {
        return this.client;
    }

    /**
     * Watches the socket the client just opened. The library is not an event emitter, so the
     * only signal that the session died is the socket itself; without this every call after a
     * server restart waited for an answer that could never come.
     */
    private bindSocket(): void {
        const socket = (this.client as unknown as { socket?: { once?: (event: string, listener: (error?: Error) => void) => void; destroyed?: boolean; writable?: boolean } }).socket;
        if (!socket || typeof socket.once !== "function" || socket === this.boundSocket) {
            return;
        }
        this.boundSocket = socket;
        const dropped = (error?: Error) => {
            if (this.dead) {
                return;
            }
            this.dead = true;
            this.connected = false;
            Console.info(`smb ${this.describe()}: the server dropped the connection${error ? `: ${error.message}` : ""}`);
            for (const listener of [...this.listeners]) {
                listener();
            }
        };
        socket.once("close", () => dropped());
        socket.once("error", (error?: Error) => dropped(error));
    }

    /** "user@host:port" without the password, for a log line. */
    private describe(): string {
        return `${this.node.user || ""}@${this.node.host || ""}:${this.node.port || 445}`;
    }

    /**
     * Tells a command in flight that the socket is gone; the returned function stops listening.
     */
    public onClose(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * Drops the session. The client cannot be reused after its socket dies - a request on it
     * never answers - so the next connect builds a new one.
     */
    public markDead(): void {
        this.dead = true;
        this.connected = false;
        const socket = (this.client as unknown as { socket?: { destroy?: () => void } }).socket;
        try {
            socket?.destroy?.();
        } catch (_error) {
            // already gone
        }
        for (const listener of [...this.listeners]) {
            listener();
        }
    }

    /** The socket behind the client, for the liveness check. */
    private socketOf(): { destroyed?: boolean; writable?: boolean } | undefined {
        return (this.client as unknown as { socket?: { destroyed?: boolean; writable?: boolean } }).socket;
    }

    /**
     * A dropped session leaves `connected` true and every request unanswered, so the flag alone
     * is not enough: the manager kept handing out a dead connection and every click hung.
     */
    public isAlive(): boolean {
        if (this.dead || !this.connected) {
            return false;
        }
        const socket = this.socketOf();
        return !!socket && !socket.destroyed && !!socket.writable;
    }

    /** The share this connection is bound to, for the tree label. */
    public get share(): string {
        return sharePathOf(this.node);
    }

    connect(callback: (err: Error | null) => void): void {
        const span = Console.span(`smb connect ${this.describe()}`);
        Console.detail("smb connect", {
            share: this.share,
            host: this.node.host,
            port: this.node.port || 445,
            user: this.node.user,
            domain: this.node.domain || "WORKGROUP",
        });
        // the client that just died is unusable: a request on it never answers
        if (this.dead || !this.isAlive()) {
            this.client = this.newClient();
            this.boundSocket = undefined;
        }
        let settled = false;
        const settle = (error: Error | null) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(this.watchdog);
            this.watchdog = undefined;
            if (error) {
                span.failed(error);
            } else {
                span.done();
            }
            callback(error);
        };
        this.watchdog = setTimeout(() => {
            this.markDead();
            settle(new Error(`SMB ${this.describe()} did not finish the login within ${Math.round(SMB_CONNECT_TIMEOUT_MS / 1000)} s.`));
        }, SMB_CONNECT_TIMEOUT_MS);
        // listing the root is the cheapest request that proves both the transport and the
        // credentials: "exists" answers false for a share the account cannot open, which
        // would look like an empty directory
        this.client.readdir("", (error) => {
            if (error) {
                this.dead = true;
                this.connected = false;
                settle(new Error(`SMB connect failed: ${error.message}`));
                return;
            }
            this.dead = false;
            this.connected = true;
            this.bindSocket();
            settle(null);
        });
    }

    query(sql: string, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values: unknown, callback?: queryCallback): void | EventEmitter;
    query(sql: string, values?: unknown, callback?: queryCallback): void | EventEmitter {
        // SMB moves files, it has no query language: the tree actions are the interface
        const error = new Error("SMB connection does not run queries; use the file tree instead.");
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

    end(): void {
        try {
            this.client.disconnect();
        } catch (_error) {
            // closing a session the server already dropped is not an error worth raising
        }
        const socket = (this.client as unknown as { socket?: { destroy?: () => void } }).socket;
        try {
            socket?.destroy?.();
        } catch (_error) {
            // already gone
        }
        this.dead = true;
        this.connected = false;
        Console.info(`smb closed ${this.describe()}`);
    }
}
