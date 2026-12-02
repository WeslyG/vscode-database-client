import { SFTPWrapper } from "ssh2";
import { Console } from "@/common/Console";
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

/** Errors that mean the session is gone rather than "this path does not exist". */
function looksLikeLostSession(error: unknown): boolean {
    const message = String((error as { message?: string })?.message || error || "");
    return /not connected|no response|connection|socket|closed|EOF|ECONNRESET|EPIPE|ETIMEDOUT|channel/i.test(message);
}

export function createSshFileTreeClient(sshConfig: SSHConfig): FileTreeClient {
    const sftp = async () => (await ClientManager.getSSH(sshConfig)).sftp;

    /**
     * Runs one SFTP call, and if the session turned out to be dead, logs in again and runs it
     * once more. The cached session is checked before it is handed out, but a server can drop
     * an idle link without telling anybody: the first call then fails, and without this retry
     * the tree stayed broken until the extension was reloaded.
     */
    async function attempt<T>(label: string, run: (client: SFTPWrapper) => Promise<T>): Promise<T> {
        try {
            return await run(await sftp());
        } catch (error) {
            if (!looksLikeLostSession(error)) {
                throw error;
            }
            Console.info(`SSH ${label}: the session is gone, logging in again`);
            ClientManager.invalidate(sshConfig);
            return run(await sftp());
        }
    }

    return {
        async list(path: string): Promise<FileTreeEntry[]> {
            return attempt("list", (client) => new Promise<FileTreeEntry[]>((resolve, reject) => {
                client.readdir(path, (error, entries) => {
                    if (error) {
                        reject(error);
                        return;
                    }
                    resolve((entries as unknown as SftpEntry[]).map(toEntry));
                });
            }));
        },

        async read(path: string): Promise<Buffer> {
            return attempt("read", (client) => new Promise<Buffer>((resolve, reject) => {
                client.readFile(path, (error: Error | null | undefined, data: Buffer) => (error ? reject(error) : resolve(data)));
            }));
        },

        async download(path: string, localPath: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            return attempt("download", (client) => new Promise<void>((resolve, reject) => {
                // fastGet streams in the background; `step` is how it reports progress
                client.fastGet(path, localPath, {
                    step: (transferred: number, _chunk: number, total: number) => onProgress?.(transferred, total),
                }, (error: Error | null | undefined) => (error ? reject(error) : resolve()));
            }));
        },

        async upload(localPath: string, path: string, onProgress?: (transferred: number, total: number) => void): Promise<void> {
            return attempt("upload", (client) => new Promise<void>((resolve, reject) => {
                client.fastPut(localPath, path, {
                    step: (transferred: number, _chunk: number, total: number) => onProgress?.(transferred, total),
                }, (error: Error | null | undefined) => (error ? reject(error) : resolve()));
            }));
        },

        async mkdir(path: string): Promise<void> {
            return attempt("mkdir", (client) => new Promise<void>((resolve, reject) => {
                client.mkdir(path, (error: Error | null | undefined) => (error ? reject(error) : resolve()));
            }));
        },

        async removeFile(path: string): Promise<void> {
            return attempt("remove", (client) => new Promise<void>((resolve, reject) => {
                client.unlink(path, (error: Error | null | undefined) => (error ? reject(error) : resolve()));
            }));
        },

        async freeSpace(path: string): Promise<number | undefined> {
            const stats = await attempt("free space", (client) => new Promise<{ bavail?: number; frsize?: number; bsize?: number } | undefined>((resolve) => {
                const extension = (client as unknown as { ext_openssh_statvfs?: (path: string, callback: (error: unknown, stats?: unknown) => void) => void }).ext_openssh_statvfs;
                if (typeof extension !== "function") {
                    resolve(undefined);
                    return;
                }
                // not every server enables the extension; an error here only means "no answer"
                extension.call(client, path, (error, value) => resolve(error ? undefined : value as { bavail?: number; frsize?: number; bsize?: number }));
            }));
            if (!stats || stats.bavail === undefined) {
                return undefined;
            }
            const blockSize = stats.frsize || stats.bsize || 1;
            return stats.bavail * blockSize;
        },

        async removeFolder(path: string): Promise<void> {
            return attempt("remove folder", (client) => new Promise<void>((resolve, reject) => {
                client.rmdir(path, (error: Error | null | undefined) => (error ? reject(error) : resolve()));
            }));
        },
    };
}
