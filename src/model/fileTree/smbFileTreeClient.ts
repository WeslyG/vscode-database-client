import { createReadStream, createWriteStream } from "fs";
import { Console } from "@/common/Console";
import { SmbClientLike, SmbConnection, SmbEntry, removeSmbFile } from "@/service/connect/smbConnection";
import { FileTreeClient, FileTreeEntry, FileTreeProfile, messageOf } from "./fileTree";
import { createTransport, localFileSize } from "./transport";

/** How a transfer reports its bytes: the progress notification draws them. */
type OnProgress = (transferred: number, total: number) => void;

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

/** A command with a one-line answer has no reason to take as long as a transfer. */
export const SMB_COMMAND_TIMEOUT_MS = 20000;
/** A transfer is limited by the link, not by the server's attention: give it room. */
export const SMB_TRANSFER_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * The client answers through a callback and nothing else, so a session that died is seen as
 * "no answer" or as the socket closing - and either is worth one fresh login.
 */
const LOST_SESSION = /no answer within|server closed the session/i;

/**
 * The delete that works on Samba: the library's own unlink asks for more rights than the share
 * allows, so it goes through the delete-on-close request, which speaks raw SMB2 to the socket.
 * It is a seam because that request cannot be answered by a fake client, and the delete is part
 * of the upload's overwrite fallback - which is worth a test of its own.
 */
export const smbOperations = {
    remove: removeSmbFile as (client: SmbClientLike, path: string) => Promise<void>,
};

/** A share entry as the tree draws it. */
function toEntry(entry: SmbEntry): FileTreeEntry {
    return {
        name: entry.name,
        isDirectory: typeof entry.isDirectory === "function" ? entry.isDirectory() : !!entry.isDirectory,
        size: entry.size || 0,
        mtime: entry.mtime,
    };
}

export function createSmbFileTreeClient(connection: SmbConnection, connectKey?: string): FileTreeClient {
    // asked per call: a reconnect swaps the client underneath, and a cached one would keep
    // sending requests into a dead socket
    const client = () => connection.getClient() as SmbClientLike;

    const transport = createTransport({
        name: "smb",
        session: connection,
        connectKey,
        commandTimeoutMs: SMB_COMMAND_TIMEOUT_MS,
        transferTimeoutMs: SMB_TRANSFER_TIMEOUT_MS,
        reconnect: () => new Promise<void>((resolve, reject) => {
            connection.connect((error) => (error ? reject(error) : resolve()));
        }),
        isLost: (error) => LOST_SESSION.test(messageOf(error)),
        context: { host: connection.target() },
    });

    /** The size of one file, for the progress bar; a missing total costs the estimate only. */
    const sizeOf = async (path: string): Promise<number> => {
        try {
            return await transport.attempt<number>("stat", path, (done) => {
                client().stat(path, (error, stats) => done(error || null, stats?.size || 0));
            });
        } catch (error) {
            Console.info(`smb stat ${path}: ${messageOf(error)}; the transfer goes on without a total`);
            return 0;
        }
    };

    /** One write attempt: opens the file, pipes a fresh local stream into it, reports bytes. */
    const writeOnce = (localPath: string, path: string, total: number, onProgress: OnProgress | undefined, done: (error: Error | null) => void) => {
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
                // the client closes the handle in both _final and _destroy, so the second close
                // reports a file that is already written and shut
                done(finished || /STATUS_FILE_CLOSED/.test(streamError.message) ? null : streamError);
            });
            const source = createReadStream(localPath);
            let transferred = 0;
            // the SMB client has no progress event of its own; counting the bytes on the way in
            // is what makes the bar move for a large upload
            source.on("data", (chunk: string | Buffer) => {
                transferred += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
                onProgress?.(transferred, total);
            });
            source.on("error", (streamError: Error) => done(streamError));
            source.pipe(stream);
        });
    };

    return {
        async list(path: string): Promise<FileTreeEntry[]> {
            const entries = await transport.run<SmbEntry[]>("listing", path, (done) => {
                client().readdir(path, { stats: true }, (error, entries) => done(error, entries || []));
            });
            return entries.map(toEntry);
        },

        async read(path: string): Promise<Buffer> {
            return transport.run<Buffer>("read", path, (done) => {
                client().readFile(path, (error, data) => done(error, data || Buffer.alloc(0)));
            }, transport.transferTimeoutMs);
        },

        async download(path: string, localPath: string, onProgress?: OnProgress): Promise<void> {
            const total = await sizeOf(path);
            return transport.run<void>("download", path, (done) => {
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
                        done(/STATUS_FILE_CLOSED/.test(streamError.message) ? null : streamError);
                    });
                    out.on("error", (writeError: Error) => done(writeError));
                    out.on("close", () => done(null));
                    stream.pipe(out);
                });
            }, transport.transferTimeoutMs);
        },

        async upload(localPath: string, path: string, onProgress?: OnProgress): Promise<void> {
            const total = await localFileSize(localPath);
            const write = () => transport.run<void>("upload", path, (done) => {
                writeOnce(localPath, path, total, onProgress, done);
            }, transport.transferTimeoutMs);
            try {
                await write();
            } catch (error) {
                // Samba answers ACCESS_DENIED to FILE_OVERWRITE_IF (and to a rename over an
                // existing file), so replacing a file means removing it first. Without this,
                // uploading a file that is already there failed with a bare "access denied".
                if (!/ACCESS_DENIED|OBJECT_NAME_COLLISION/.test(messageOf(error))) {
                    throw error;
                }
                Console.info(`smb upload ${path}: the share will not overwrite, removing the old file first`);
                await transport.run<void>("delete", path, (done) => {
                    smbOperations.remove(client(), path).then(() => done(null), (deleteError) => done(deleteError));
                }).catch((deleteError) => {
                    // nothing there is the expected case; anything else is why the write failed
                    if (!/OBJECT_NAME_NOT_FOUND/.test(messageOf(deleteError))) {
                        throw deleteError;
                    }
                });
                await write();
            }
        },

        async mkdir(path: string): Promise<void> {
            return transport.run<void>("create folder", path, (done) => {
                client().mkdir(path, (error) => done(error));
            });
        },

        async removeFile(path: string): Promise<void> {
            return transport.run<void>("delete", path, (done) => {
                // the library's own unlink asks for more rights than Samba allows, so this goes
                // through the delete-on-close request; it answers through a promise
                smbOperations.remove(client(), path).then(() => done(null), (error) => done(error));
            });
        },

        async removeFolder(path: string): Promise<void> {
            return transport.run<void>("remove folder", path, (done) => {
                client().rmdir(path, (error) => done(error));
            });
        },
    };
}
