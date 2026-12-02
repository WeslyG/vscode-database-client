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

/** How long a listing or a read may take before the connection is considered lost. */
export const FTP_OPERATION_TIMEOUT_MS = 30000;
/** A command with a one-line answer has no reason to take as long as a listing. */
export const FTP_COMMAND_TIMEOUT_MS = 15000;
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
    connection?: { onClose(listener: () => void): () => void },
): Promise<T> {
    const span = Console.span(`ftp ${label}`);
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
                span.failed(error);
                reject(error);
            } else {
                span.done();
                resolve(value as T);
            }
        };
        const timer = setTimeout(() => {
            finish(new Error(`FTP ${label} got no answer within ${Math.round(timeoutMs / 1000)} s: the server may have closed the connection.`));
        }, timeoutMs);
        // the socket can die mid-command: the library answers nothing then, and the command
        // would sit until the timeout even though the connection is known to be gone
        unsubscribe = connection?.onClose?.(() => finish(new Error("FTP server closed the connection.")));
        run(finish);
    });
}

/**
 * The server's own reply is what explains a failure ("550 Delete operation failed."), but it
 * does not say what was being deleted. The path and the code go in front of it.
 */
function targeted(target: string, error: unknown): Error {
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: number } | undefined)?.code;
    const withCode = code ? `[${code}] ${message}` : message;
    return new Error(`${target}: ${withCode}`);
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
    }, FTP_OPERATION_TIMEOUT_MS, connection);

    /**
     * A connection the server closed mid-life answers nothing at all; one fresh login is
     * usually all it takes, and repeating a listing or an upload is harmless.
     */
    // a fresh login fixes the link but does not clear the red on its own: the connection did
    // die, and the row keeps saying so until the user opens it again
    const reconnect = () => new Promise<void>((resolve, reject) => {
        connection.connect((error) => (error ? reject(error) : resolve()));
    });
    async function retrying<T>(label: string, operation: () => Promise<T>): Promise<T> {
        // the socket is already known to be gone: no point waiting for a timeout first
        let recovered = false;
        if (typeof connection.isAlive === "function" && !connection.isAlive()) {
            if (connectKey) {
                // the row turns red before anything is retried: the connection really is dead,
                // and the user asked to see that, not to have it hidden behind a silent retry
                AvailabilityRegistry.markOffline(connectKey, new Error("FTP server closed the connection."), 1, 0);
            }
            Console.info(`ftp ${label}: the connection is gone, logging in again`);
            await reconnect();
            recovered = true;
        }
        try {
            const result = await operation();
            if (recovered && connectKey) {
                // the work went through, so the row is not offline any more
                AvailabilityRegistry.markOnline(connectKey);
            }
            return result;
        } catch (error) {
            if (!(error instanceof Error) || !/no answer within|server closed the connection/.test(error.message)) {
                throw error;
            }
            // the library keeps the unanswered command in its queue: without dropping the
            // socket every later command waits for the same timeout again
            Console.info(`ftp ${label}: ${error.message}`);
            connection.markDead?.();
            await reconnect();
            if (connectKey) {
                AvailabilityRegistry.markOnline(connectKey);
            }
            Console.info(`ftp ${label}: logged in again, repeating the operation`);
            return operation();
        }
    }

    return {
        async list(path: string): Promise<FileTreeEntry[]> {
            const items = await retrying("listing", () => list(path));
            // the parser leaves device files without a name, and one of those in /dev was
            // enough to throw out of the whole branch
            return items.filter((item) => item && item.name).map(toEntry);
        },

        async read(path: string): Promise<Buffer> {
            return retrying("read", () => attempt<Buffer>("read", (done) => {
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
            }, FTP_TRANSFER_TIMEOUT_MS, connection));
        },

        async download(path: string, localPath: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            const size = await sizeOf(path);
            return retrying("download", () => attempt<void>("download", (done) => {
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
            }, FTP_TRANSFER_TIMEOUT_MS, connection));
        },

        async upload(localPath: string, path: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            const total = await sizeOfLocal(localPath);
            // an upload is a rewrite: repeating it after a lost connection is harmless, and
            // that is exactly the case where the user saw a new file never appear
            return retrying("upload", () => attempt<void>("upload", (done) => {
                // a fresh stream per attempt: a retry cannot rewind the one already sent
                const source = createReadStream(localPath);
                let transferred = 0;
                source.on("data", (chunk: string | Buffer) => {
                    transferred += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
                    onProgress?.(transferred, total);
                });
                source.on("error", (streamError: Error) => done(streamError));
                client.put(source, path, (error) => done(error));
            }, FTP_TRANSFER_TIMEOUT_MS, connection));
        },

        async mkdir(path: string): Promise<void> {
            // the same recovery as a listing: after an idle drop this used to wait 30 s and fail
            return retrying("create folder", () => attempt<void>("create folder", (done) => {
                client.mkdir(path, (error) => done(error ? targeted(path, error) : error));
            }, FTP_COMMAND_TIMEOUT_MS, connection));
        },

        async removeFile(path: string): Promise<void> {
            return retrying("delete", () => attempt<void>("delete", (done) => {
                client.delete(path, (error) => done(error ? targeted(path, error) : error));
            }, FTP_COMMAND_TIMEOUT_MS, connection));
        },

        async removeFolder(path: string): Promise<void> {
            return retrying("remove folder", () => attempt<void>("remove folder", (done) => {
                client.rmdir(path, (error) => done(error ? targeted(path, error) : error));
            }, FTP_COMMAND_TIMEOUT_MS, connection));
        },
    };

    /** The size of the local file being uploaded, for the progress bar. */
    async function sizeOfLocal(path: string): Promise<number> {
        return new Promise<number>((resolve) => {
            stat(path, (error, stats) => resolve(error || !stats ? 0 : stats.size));
        });
    }

    /**
     * The size of one file, for the progress bar. SIZE asks about the file itself; listing the
     * parent folder was a whole directory read for one number. A server that does not answer
     * costs the total, not the download, but the stuck command is dropped so the transfer
     * that follows is not queued behind it.
     */
    async function sizeOf(path: string): Promise<number> {
        const withSize = client as Client.FtpClient & { size?: (path: string, callback: (error: Error | null, size?: number) => void) => void };
        if (typeof withSize.size !== "function") {
            return 0;
        }
        try {
            return await attempt<number>("size", (done) => {
                withSize.size?.(path, (error, size) => done(error || null, Number(size) || 0));
            }, FTP_COMMAND_TIMEOUT_MS);
        } catch (error) {
            Console.info(`ftp size ${path}: ${(error as Error).message}; the transfer goes on without a total`);
            connection.markDead?.();
            return 0;
        }
    }
}
