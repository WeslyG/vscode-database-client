import { SmbClientLike, SmbConnection, SmbEntry, removeSmbFile } from "@/service/connect/smbConnection";
import { AvailabilityRegistry } from "@/service/connect/availability";
import { createReadStream, createWriteStream, stat } from "fs";
import { Console } from "@/common/Console";
import { FileTreeClient, FileTreeEntry, FileTreeProfile } from "./fileTree";

/**
 * SMB addresses the root of a share as the empty string, and children as "dir/file" without a
 * leading separator - unlike FTP, and unlike a POSIX path.
 */
export const SMB_PROFILE: FileTreeProfile = {
    connectionContext: "smbConnection",
    folderContext: "smbFolder",
    fileContext: "smbFile",
    linkContext: "smbFile",
    rootPath: "",
    join(parentPath: string, name: string): string {
        const parent = String(parentPath || "").replace(/^\/+|\/+$/g, "");
        const child = String(name || "").replace(/^\/+|\/+$/g, "");
        return parent ? `${parent}/${child}` : child;
    },
};

/** How long a one-line SMB request may take before the session is considered lost. */
export const SMB_COMMAND_TIMEOUT_MS = 20000;
/** A transfer is limited by the link, not by the server's attention: give it room. */
export const SMB_TRANSFER_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Runs one SMB request and gives up after `timeoutMs`.
 *
 * The client library reports an answer through a callback and nothing else: when the session
 * has died the callback simply never runs, so every action hung forever - no file, no error,
 * nothing to click. The socket dying wakes the request immediately, which is the common case;
 * the timeout covers a server that keeps the socket open and stops answering.
 */
export function attempt<T>(
    label: string,
    target: string,
    run: (done: (error: Error | null, value?: T) => void) => void,
    timeoutMs: number = SMB_COMMAND_TIMEOUT_MS,
    connection?: { onClose(listener: () => void): () => void },
): Promise<T> {
    const span = Console.span(`smb ${label}`);
    return new Promise<T>((resolve, reject) => {
        let settled = false;
        let unsubscribe: (() => void) | undefined;
        const finish = (error: Error | null, value?: T) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            unsubscribe?.();
            if (error) {
                const described = describeFailure(target, error);
                span.failed(described);
                reject(described);
            } else {
                span.done();
                resolve(value as T);
            }
        };
        const timer = setTimeout(() => {
            finish(new Error(`got no answer within ${Math.round(timeoutMs / 1000)} s: the server may have closed the session`));
        }, timeoutMs);
        unsubscribe = connection?.onClose?.(() => finish(new Error("the server closed the session")));
        run(finish);
    });
}

/** "STATUS_..." on its own does not say which file; the target goes in front of it. */
function describeFailure(target: string, error: Error): Error {
    const code = (error as { code?: unknown }).code;
    // the SMB library already puts "STATUS_..." in the message; repeating it adds nothing
    const codeText = code === undefined || code === null || error.message.includes(String(code))
        ? ""
        : ` [${String(code)}]`;
    return new Error(`${target}: ${error.message}${codeText}`);
}

function toEntry(entry: SmbEntry): FileTreeEntry {
    return {
        name: entry.name,
        isDirectory: entry.isDirectory(),
        size: entry.size || 0,
        mtime: entry.mtime instanceof Date ? entry.mtime : undefined,
    };
}

export function createSmbFileTreeClient(connection: SmbConnection, connectKey?: string): FileTreeClient {
    // asked per call: a reconnect swaps the client underneath, and a cached one would keep
    // sending requests into a dead socket
    const client = () => connection.getClient() as SmbClientLike;

    const reconnect = () => new Promise<void>((resolve, reject) => {
        connection.connect((error) => (error ? reject(error) : resolve()));
    });

    /**
     * The same recovery the FTP client has: a dead session is declared dead, a new client logs
     * in, and the operation - which is safe to repeat - runs again.
     */
    async function retrying<T>(label: string, operation: () => Promise<T>): Promise<T> {
        let recovered = false;
        if (typeof connection.isAlive === "function" && !connection.isAlive()) {
            if (connectKey) {
                AvailabilityRegistry.markOffline(connectKey, new Error("SMB server closed the connection."), 1, 0);
            }
            Console.info(`smb ${label}: the session is gone, logging in again`);
            await reconnect();
            recovered = true;
        }
        try {
            const result = await operation();
            if (recovered && connectKey) {
                AvailabilityRegistry.markOnline(connectKey);
            }
            return result;
        } catch (error) {
            if (!(error instanceof Error) || !/got no answer within|closed the session/.test(error.message)) {
                throw error;
            }
            Console.info(`smb ${label}: ${error.message}`);
            connection.markDead?.();
            await reconnect();
            if (connectKey) {
                AvailabilityRegistry.markOnline(connectKey);
            }
            Console.info(`smb ${label}: logged in again, repeating the operation`);
            return operation();
        }
    }

    return {
        async list(path: string): Promise<FileTreeEntry[]> {
            Console.detail("smb list", { path });
            const entries = await retrying("list", () => attempt<SmbEntry[]>("list", path, (done) => {
                client().readdir(path, { stats: true }, (error, entries) => done(error, entries || []));
            }, SMB_COMMAND_TIMEOUT_MS, connection));
            return entries
                .filter((entry) => entry && entry.name && entry.name !== "." && entry.name !== "..")
                .map(toEntry);
        },

        async read(path: string): Promise<Buffer> {
            Console.detail("smb read", { path });
            return retrying("read", () => attempt<Buffer>("read", path, (done) => {
                client().readFile(path, (error, data) => done(error, data || Buffer.alloc(0)));
            }, SMB_TRANSFER_TIMEOUT_MS, connection));
        },

        async download(path: string, localPath: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            const total = await sizeOf(path);
            Console.detail("smb download", { path, localPath, total });
            return retrying("download", () => attempt<void>("download", path, (done) => {
                client().createReadStream(path, {}, (error, stream) => {
                    if (error || !stream) {
                        done(error || new Error("SMB did not open a stream."));
                        return;
                    }
                    const out = createWriteStream(localPath);
                    let transferred = 0;
                    stream.on("data", (chunk: Buffer) => {
                        transferred += chunk.length;
                        onProgress?.(transferred, total);
                    });
                    stream.on("error", (streamError: Error) => {
                        // the client closes the handle itself and then reports it as closed
                        if (/STATUS_FILE_CLOSED/.test(streamError.message)) {
                            done(null);
                            return;
                        }
                        done(streamError);
                    });
                    out.on("error", (writeError: Error) => done(writeError));
                    out.on("close", () => done(null));
                    stream.pipe(out);
                });
            }, SMB_TRANSFER_TIMEOUT_MS, connection));
        },

        async upload(localPath: string, path: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            const total = await sizeOfLocal(localPath);
            Console.detail("smb upload", { localPath, path, total });
            const write = () => retrying("upload", () => attempt<void>("upload", path, (done) => {
                client().createWriteStream(path, { flags: "w" }, (error, stream) => {
                    if (error || !stream) {
                        done(error || new Error("SMB did not open a stream."));
                        return;
                    }
                    let finished = false;
                    stream.on("close", () => {
                        finished = true;
                        done(null);
                    });
                    stream.on("error", (streamError: Error) => {
                        // the client closes the handle in both _final and _destroy, so the
                        // second close reports a file that is already written and shut
                        if (finished || /STATUS_FILE_CLOSED/.test(streamError.message)) {
                            done(null);
                            return;
                        }
                        done(streamError);
                    });
                    const source = createReadStream(localPath);
                    let transferred = 0;
                    // the SMB client has no progress event of its own; counting the bytes on
                    // the way in is what makes the bar move for a large upload
                    source.on("data", (chunk: string | Buffer) => {
                        transferred += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
                        onProgress?.(transferred, total);
                    });
                    source.pipe(stream);
                });
            }, SMB_TRANSFER_TIMEOUT_MS, connection));
            try {
                await write();
                return;
            } catch (error) {
                // Samba answers ACCESS_DENIED to FILE_OVERWRITE_IF (and to a rename over an
                // existing file), so replacing a file means removing it first. Without this,
                // uploading a file that is already there failed with a bare "access denied".
                if (!(error instanceof Error) || !/ACCESS_DENIED|OBJECT_NAME_COLLISION/.test(error.message)) {
                    throw error;
                }
                Console.info(`smb upload ${path}: the share will not overwrite, removing the old file first`);
            }
            await retrying("delete", () => attempt<void>("delete", path, (done) => {
                removeSmbFile(client(), path).then(() => done(null), (deleteError) => done(deleteError));
            }, SMB_COMMAND_TIMEOUT_MS, connection)).catch((error) => {
                // nothing there is the expected case; anything else is why the write failed
                if (!/OBJECT_NAME_NOT_FOUND/.test(String((error as Error)?.message))) {
                    throw error;
                }
            });
            await write();
        },

        async mkdir(path: string): Promise<void> {
            Console.detail("smb mkdir", { path });
            return retrying("create folder", () => attempt<void>("create folder", path, (done) => {
                client().mkdir(path, (error) => done(error));
            }, SMB_COMMAND_TIMEOUT_MS, connection));
        },

        async removeFile(path: string): Promise<void> {
            Console.detail("smb delete", { path });
            return retrying("delete", () => attempt<void>("delete", path, (done) => {
                // the library's own unlink asks for more rights than Samba allows, so this goes
                // through the delete-on-close request; it answers through a promise
                removeSmbFile(client(), path).then(() => done(null), (error) => done(error));
            }, SMB_COMMAND_TIMEOUT_MS, connection));
        },

        async removeFolder(path: string): Promise<void> {
            Console.detail("smb remove folder", { path });
            return retrying("remove folder", () => attempt<void>("remove folder", path, (done) => {
                client().rmdir(path, (error) => done(error));
            }, SMB_COMMAND_TIMEOUT_MS, connection));
        },
    };

    /** The size of the local file being uploaded, for the progress bar. */
    async function sizeOfLocal(path: string): Promise<number> {
        return new Promise<number>((resolve) => {
            stat(path, (error, stats) => resolve(error || !stats ? 0 : stats.size));
        });
    }

    /**
     * The size of one file, for the progress bar. A stat on a dead session never answers, so it
     * is bounded: a missing total costs the estimate, not the download.
     */
    async function sizeOf(path: string): Promise<number> {
        try {
            return await attempt<number>("stat", path, (done) => {
                client().stat(path, (error, stats) => done(error || null, stats?.size || 0));
            }, SMB_COMMAND_TIMEOUT_MS, connection);
        } catch (error) {
            Console.info(`smb stat ${path}: ${(error as Error).message}; the transfer goes on without a total`);
            return 0;
        }
    }
}
