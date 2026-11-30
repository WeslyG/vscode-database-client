import { FTPConnection } from "@/service/connect/ftpConnection";
import { createWriteStream } from "fs";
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

/** The listing parser knows files, folders and links; a device entry has no name to show. */
function toEntry(item: Client.ListingElement): FileTreeEntry {
    return {
        name: item.name,
        isDirectory: item.type === "d",
        isLink: item.type === "l",
        size: item.size || 0,
    };
}

export function createFtpFileTreeClient(connection: FTPConnection): FileTreeClient {
    const client = connection.getClient() as Client.FtpClient;

    const list = (path: string) => new Promise<Client.ListingElement[]>((resolve, reject) => {
        client.list(path, (error, items) => (error ? reject(error) : resolve(items || [])));
    });

    return {
        async list(path: string): Promise<FileTreeEntry[]> {
            const items = await list(path);
            // the parser leaves device files without a name, and one of those in /dev was
            // enough to throw out of the whole branch
            return items.filter((item) => item && item.name).map(toEntry);
        },

        async read(path: string): Promise<Buffer> {
            return new Promise<Buffer>((resolve, reject) => {
                client.get(path, (error, stream) => {
                    if (error) {
                        reject(error);
                        return;
                    }
                    const chunks: Buffer[] = [];
                    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
                    stream.on("error", (streamError: Error) => reject(streamError));
                    stream.on("end", () => resolve(Buffer.concat(chunks)));
                });
            });
        },

        async download(path: string, localPath: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            const size = await sizeOf(path);
            return new Promise<void>((resolve, reject) => {
                client.get(path, (error, stream) => {
                    if (error) {
                        reject(error);
                        return;
                    }
                    const out = createWriteStream(localPath);
                    let transferred = 0;
                    stream.on("data", (chunk: Buffer) => {
                        transferred += chunk.length;
                        onProgress?.(transferred, size);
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
                client.put(localPath, path, (error) => (error ? reject(error) : resolve()));
            });
        },

        async mkdir(path: string): Promise<void> {
            return new Promise<void>((resolve, reject) => {
                client.mkdir(path, (error) => (error ? reject(error) : resolve()));
            });
        },

        async removeFile(path: string): Promise<void> {
            return new Promise<void>((resolve, reject) => {
                client.delete(path, (error) => (error ? reject(error) : resolve()));
            });
        },

        async removeFolder(path: string): Promise<void> {
            return new Promise<void>((resolve, reject) => {
                client.rmdir(path, (error) => (error ? reject(error) : resolve()));
            });
        },
    };

    /** The size of one file, for the progress bar; the server may not report it. */
    async function sizeOf(path: string): Promise<number> {
        const parent = path.slice(0, path.lastIndexOf("/") + 1) || "/";
        const name = path.slice(path.lastIndexOf("/") + 1);
        const items = await list(parent);
        const found = items.find((item) => item.name === name);
        return found?.size || 0;
    }
}
