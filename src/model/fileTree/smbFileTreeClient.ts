import { SmbClientLike, SmbConnection, SmbEntry, removeSmbFile } from "@/service/connect/smbConnection";
import { createReadStream, createWriteStream } from "fs";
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

function toEntry(entry: SmbEntry): FileTreeEntry {
    return {
        name: entry.name,
        isDirectory: entry.isDirectory(),
        size: entry.size || 0,
        mtime: entry.mtime instanceof Date ? entry.mtime : undefined,
    };
}

export function createSmbFileTreeClient(connection: SmbConnection): FileTreeClient {
    const client = connection.getClient() as SmbClientLike;

    const readdir = (path: string) => new Promise<SmbEntry[]>((resolve, reject) => {
        client.readdir(path, { stats: true }, (error, entries) => (error ? reject(error) : resolve(entries || [])));
    });

    return {
        async list(path: string): Promise<FileTreeEntry[]> {
            const entries = await readdir(path);
            return entries
                .filter((entry) => entry && entry.name && entry.name !== "." && entry.name !== "..")
                .map(toEntry);
        },

        async read(path: string): Promise<Buffer> {
            return new Promise<Buffer>((resolve, reject) => {
                client.readFile(path, (error, data) => (error ? reject(error) : resolve(data || Buffer.alloc(0))));
            });
        },

        async download(path: string, localPath: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            const total = await sizeOf(client, path);
            return new Promise<void>((resolve, reject) => {
                client.createReadStream(path, {}, (error, stream) => {
                    if (error || !stream) {
                        reject(error || new Error("SMB did not open a stream."));
                        return;
                    }
                    const out = createWriteStream(localPath);
                    let transferred = 0;
                    stream.on("data", (chunk: Buffer) => {
                        transferred += chunk.length;
                        onProgress?.(transferred, total);
                    });
                    stream.on("error", (streamError: Error) => reject(streamError));
                    out.on("error", (writeError: Error) => reject(writeError));
                    out.on("close", () => resolve());
                    stream.pipe(out);
                });
            });
        },

        async upload(localPath: string, path: string): Promise<void> {
            return new Promise<void>((resolve, reject) => {
                client.createWriteStream(path, (error, stream) => {
                    if (error || !stream) {
                        reject(error || new Error("SMB did not open a stream."));
                        return;
                    }
                    let finished = false;
                    stream.on("close", () => {
                        finished = true;
                        resolve();
                    });
                    stream.on("error", (streamError: Error) => {
                        // the client closes the handle in both _final and _destroy, so the
                        // second close reports a file that is already written and shut
                        if (finished || /STATUS_FILE_CLOSED/.test(streamError.message)) {
                            resolve();
                            return;
                        }
                        reject(streamError);
                    });
                    createReadStream(localPath).pipe(stream);
                });
            });
        },

        async mkdir(path: string): Promise<void> {
            return new Promise<void>((resolve, reject) => {
                client.mkdir(path, (error) => (error ? reject(error) : resolve()));
            });
        },

        async removeFile(path: string): Promise<void> {
            await removeSmbFile(client, path);
        },

        async removeFolder(path: string): Promise<void> {
            return new Promise<void>((resolve, reject) => {
                client.rmdir(path, (error) => (error ? reject(error) : resolve()));
            });
        },
    };
}

async function sizeOf(client: SmbClientLike, path: string): Promise<number> {
    return new Promise<number>((resolve) => {
        client.stat(path, (error, stats) => resolve(error || !stats ? 0 : stats.size));
    });
}
