import { SSHConfig } from "@/model/interface/sshConfig";
import { ClientManager } from "@/service/ssh/clientManager";
import { FileTreeClient, FileTreeEntry, FileTreeProfile } from "./fileTree";

/** SFTP speaks POSIX paths; the root of a login is "/". */
export const SSH_PROFILE: FileTreeProfile = {
    connectionContext: "sshConnection",
    folderContext: "folder",
    fileContext: "file",
    linkContext: "link",
    rootPath: "/",
    join(parentPath: string, name: string): string {
        const parent = String(parentPath || "/");
        return parent.endsWith("/") ? `${parent}${name}` : `${parent}/${name}`;
    },
};

/**
 * ssh2 reports a folder as the "d" of the long listing, a symlink as "l", and everything else
 * as a file.
 */
interface SftpEntry {
    filename: string;
    longname: string;
    attrs: { size: number; mtime?: number };
}

function toEntry(entry: SftpEntry): FileTreeEntry {
    const mode = String(entry.longname || "");
    return {
        name: entry.filename,
        isDirectory: mode.startsWith("d"),
        isLink: mode.startsWith("l"),
        size: entry.attrs?.size || 0,
        mtime: entry.attrs?.mtime ? new Date(entry.attrs.mtime * 1000) : undefined,
    };
}

export function createSshFileTreeClient(sshConfig: SSHConfig): FileTreeClient {
    const sftp = async () => (await ClientManager.getSSH(sshConfig)).sftp;

    return {
        async list(path: string): Promise<FileTreeEntry[]> {
            const client = await sftp();
            return new Promise<FileTreeEntry[]>((resolve, reject) => {
                client.readdir(path, (error, entries) => {
                    if (error) {
                        reject(error);
                        return;
                    }
                    resolve((entries as unknown as SftpEntry[]).map(toEntry));
                });
            });
        },

        async read(path: string): Promise<Buffer> {
            const client = await sftp();
            return new Promise<Buffer>((resolve, reject) => {
                client.readFile(path, (error: Error | null | undefined, data: Buffer) => (error ? reject(error) : resolve(data)));
            });
        },

        async download(path: string, localPath: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            const client = await sftp();
            return new Promise<void>((resolve, reject) => {
                // fastGet streams in the background; `step` is how it reports progress
                client.fastGet(path, localPath, {
                    step: (transferred: number, _chunk: number, total: number) => onProgress?.(transferred, total),
                }, (error: Error | null | undefined) => (error ? reject(error) : resolve()));
            });
        },

        async upload(localPath: string, path: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            const client = await sftp();
            return new Promise<void>((resolve, reject) => {
                client.fastPut(localPath, path, {
                    step: (transferred: number, _chunk: number, total: number) => onProgress?.(transferred, total),
                }, (error: Error | null | undefined) => (error ? reject(error) : resolve()));
            });
        },

        async mkdir(path: string): Promise<void> {
            const client = await sftp();
            return new Promise<void>((resolve, reject) => {
                client.mkdir(path, (error: Error | null | undefined) => (error ? reject(error) : resolve()));
            });
        },

        async removeFile(path: string): Promise<void> {
            const client = await sftp();
            return new Promise<void>((resolve, reject) => {
                client.unlink(path, (error: Error | null | undefined) => (error ? reject(error) : resolve()));
            });
        },

        async freeSpace(path: string): Promise<number | undefined> {
            const client = await sftp();
            const stats = await new Promise<{ bavail?: number; frsize?: number; bsize?: number } | undefined>((resolve) => {
                const extension = (client as unknown as { ext_openssh_statvfs?: (path: string, callback: (error: unknown, stats?: unknown) => void) => void }).ext_openssh_statvfs;
                if (typeof extension !== "function") {
                    resolve(undefined);
                    return;
                }
                // not every server enables the extension; an error here only means "no answer"
                extension.call(client, path, (error, value) => resolve(error ? undefined : value as { bavail?: number; frsize?: number; bsize?: number }));
            });
            if (!stats || stats.bavail === undefined) {
                return undefined;
            }
            const blockSize = stats.frsize || stats.bsize || 1;
            return stats.bavail * blockSize;
        },

        async removeFolder(path: string): Promise<void> {
            const client = await sftp();
            return new Promise<void>((resolve, reject) => {
                client.rmdir(path, (error: Error | null | undefined) => (error ? reject(error) : resolve()));
            });
        },
    };
}
