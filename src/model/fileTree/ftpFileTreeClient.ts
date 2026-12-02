import { FTPConnection } from "@/service/connect/ftpConnection";
import { AvailabilityRegistry } from "@/service/connect/availability";
import { createReadStream, createWriteStream, stat } from "fs";
import { Console } from "@/common/Console";
import * as Client from "@/model/ftp/lib/connection";
import { FileTreeClient, FileTreeEntry, FileTreeProfile } from "./fileTree";

/** FTP keeps a trailing slash on every folder and the root is "/". */
export const FTP_PROFILE: FileTreeProfile = {
    connectionContext: "ftpConnection",
    folderContext: "ftpFolder",
    fileContext: "ftpFile",
    linkContext: "ftpFile",
    rootPath: "/",
    join(parentPath: string, name: string): string {
        const parent = parentPath.endsWith("/") ? parentPath : `${parentPath}/`;
        return `${parent}${name}`;
    },
};

/** How long one FTP command may take before the connection is considered lost. */
export const FTP_OPERATION_TIMEOUT_MS = 30000;
/** A transfer is limited by the link, not by the server's attention: give it room. */
export const FTP_TRANSFER_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Runs one FTP command and gives up after `timeoutMs`.
 *
 * The client library reports an answer through a callback and nothing else: when the server
 * has dropped the control connection, the callback simply never runs, so every action that
 * touched the server looked like it did nothing at all - no file, no error, no way to tell.
 */
export function attempt<T>(
    label: string,
    run: (done: (error: Error | null, value?: T) => void) => void,
    timeoutMs: number = FTP_OPERATION_TIMEOUT_MS,
): Promise<T> {
    const span = Console.span(`ftp ${label}`);
    return new Promise<T>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) {
                return;
            }
            settled = true;
            const error = new Error(`FTP ${label} got no answer within ${Math.round(timeoutMs / 1000)} s: the server may have closed the connection.`);
            span.failed(error);
            reject(error);
        }, timeoutMs);
        run((error, value) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            if (error) {
                span.failed(error);
                reject(error);
            } else {
                span.done();
                resolve(value as T);
            }
        });
    });
}

/** The listing parser knows files, folders and links; a device entry has no name to show. */
function toEntry(item: Client.ListingElement): FileTreeEntry {
    return {
        name: item.name,
        isDirectory: item.type === "d",
        isLink: item.type === "l",
        size: item.size || 0,
    };
}

export function createFtpFileTreeClient(connection: FTPConnection, connectKey?: string): FileTreeClient {
    const client = connection.getClient() as Client.FtpClient;

    const list = (path: string) => attempt<Client.ListingElement[]>("listing", (done) => {
        client.list(path, (error, items) => done(error, items || []));
    });

    /**
     * A connection the server closed mid-life answers nothing at all; one fresh login is
     * usually all it takes, and repeating a listing or an upload is harmless.
     */
    // a fresh login fixes the link but does not clear the red on its own: the connection did
    // die, and the row keeps saying so until the user opens it again
    const reconnect = () => new Promise<void>((resolve, reject) => {
        connection.connect((error) => (error ? reject(error) : resolve()));
    });
    async function retrying<T>(operation: () => Promise<T>): Promise<T> {
        // the socket is already known to be gone: no point waiting for a timeout first
        if (typeof connection.isAlive === "function" && !connection.isAlive()) {
            if (connectKey) {
                // the row turns red before anything is retried: the connection really is dead,
                // and the user asked to see that, not to have it hidden behind a silent retry
                AvailabilityRegistry.markOffline(connectKey, new Error("FTP server closed the connection."), 1, 0);
            }
            await reconnect();
        }
        try {
            return await operation();
        } catch (error) {
            if (!(error instanceof Error) || !/no answer within/.test(error.message)) {
                throw error;
            }
            await reconnect();
            return operation();
        }
    }

    return {
        async list(path: string): Promise<FileTreeEntry[]> {
            const items = await retrying(() => list(path));
            // the parser leaves device files without a name, and one of those in /dev was
            // enough to throw out of the whole branch
            return items.filter((item) => item && item.name).map(toEntry);
        },

        async read(path: string): Promise<Buffer> {
            return retrying(() => attempt<Buffer>("read", (done) => {
                client.get(path, (error, stream) => {
                    if (error) {
                        done(error);
                        return;
                    }
                    const chunks: Buffer[] = [];
                    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
                    stream.on("error", (streamError: Error) => done(streamError));
                    stream.on("end", () => done(null, Buffer.concat(chunks)));
                });
            }, FTP_TRANSFER_TIMEOUT_MS));
        },

        async download(path: string, localPath: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            const size = await sizeOf(path);
            return retrying(() => attempt<void>("download", (done) => {
                client.get(path, (error, stream) => {
                    if (error) {
                        done(error);
                        return;
                    }
                    const out = createWriteStream(localPath);
                    let transferred = 0;
                    stream.on("data", (chunk: Buffer) => {
                        transferred += chunk.length;
                        onProgress?.(transferred, size);
                    });
                    stream.on("error", (streamError: Error) => done(streamError));
                    out.on("error", (writeError: Error) => done(writeError));
                    out.on("close", () => done(null));
                    stream.pipe(out);
                });
            }, FTP_TRANSFER_TIMEOUT_MS));
        },

        async upload(localPath: string, path: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            const total = await sizeOfLocal(localPath);
            // an upload is a rewrite: repeating it after a lost connection is harmless, and
            // that is exactly the case where the user saw a new file never appear
            return retrying(() => attempt<void>("upload", (done) => {
                // a fresh stream per attempt: a retry cannot rewind the one already sent
                const source = createReadStream(localPath);
                let transferred = 0;
                source.on("data", (chunk: string | Buffer) => {
                    transferred += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
                    onProgress?.(transferred, total);
                });
                source.on("error", (streamError: Error) => done(streamError));
                client.put(source, path, (error) => done(error));
            }, FTP_TRANSFER_TIMEOUT_MS));
        },

        async mkdir(path: string): Promise<void> {
            return attempt<void>("create folder", (done) => {
                client.mkdir(path, (error) => done(error));
            });
        },

        async removeFile(path: string): Promise<void> {
            return attempt<void>("delete", (done) => {
                client.delete(path, (error) => done(error));
            });
        },

        async removeFolder(path: string): Promise<void> {
            return attempt<void>("remove folder", (done) => {
                client.rmdir(path, (error) => done(error));
            });
        },
    };

    /** The size of one file, for the progress bar; the server may not report it. */
    async function sizeOfLocal(path: string): Promise<number> {
    return new Promise<number>((resolve) => {
        stat(path, (error, stats) => resolve(error || !stats ? 0 : stats.size));
    });
}

async function sizeOf(path: string): Promise<number> {
        const parent = path.slice(0, path.lastIndexOf("/") + 1) || "/";
        const name = path.slice(path.lastIndexOf("/") + 1);
        const items = await retrying(() => list(parent));
        const found = items.find((item) => item.name === name);
        return found?.size || 0;
    }
}
