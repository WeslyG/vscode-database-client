import { SFTPWrapper } from "ssh2";
import { SSHConfig } from "@/model/interface/sshConfig";
import { SshSessions } from "@/service/ssh/sshSession";
import { ProfileLifecycle } from "@/service/profileLifecycle";
import { FileTreeClient, FileTreeEntry, FileTreeProfile } from "./fileTree";
import { createTransport, Responder } from "./transport";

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

/** A command with a one-line answer has no reason to take as long as a transfer. */
export const SFTP_COMMAND_TIMEOUT_MS = 20000;
/** A transfer is limited by the link, not by the server's attention: give it room. */
export const SFTP_TRANSFER_TIMEOUT_MS = 10 * 60 * 1000;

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

/** How a transfer reports its bytes: the progress notification draws them. */
type OnProgress = (transferred: number, total: number) => void;

export function createSshFileTreeClient(sshConfig: SSHConfig, connectKey?: string): FileTreeClient {
    const version = ProfileLifecycle.version(sshConfig.key);
    const ensureCurrent = () => {
        if (version !== ProfileLifecycle.version(sshConfig.key)) throw new Error(ProfileLifecycle.closedMessage());
    };
    /**
     * The pooled session has no "my socket died" hook of its own, so one is built here: ssh2's
     * client is an event emitter, and its close is what wakes a transfer that is waiting. Without
     * it a transfer that lost the link sat until the ten-minute transfer timeout - the other two
     * transports wake at once.
     */
    const session = {
        isAlive: () => SshSessions.isConnected(sshConfig),
        markDead: () => SshSessions.invalidate(sshConfig),
        onClose(listener: () => void): () => void {
            let disposed = false;
            let detach: (() => void) | undefined;
            SshSessions.getSession(sshConfig).then((current) => {
                if (disposed) {
                    return;
                }
                const drop = () => listener();
                const client = current.client as unknown as {
                    once(event: string, listener: () => void): void;
                    removeListener?(event: string, listener: () => void): void;
                };
                client.once("close", drop);
                client.once("error", drop);
                detach = () => {
                    client.removeListener?.("close", drop);
                    client.removeListener?.("error", drop);
                };
            }, () => undefined);
            return () => {
                disposed = true;
                detach?.();
            };
        },
    };

    const transport = createTransport({
        name: "sftp",
        session,
        connectKey,
        ensureCurrent,
        commandTimeoutMs: SFTP_COMMAND_TIMEOUT_MS,
        transferTimeoutMs: SFTP_TRANSFER_TIMEOUT_MS,
        // the session is pooled: a dead one is dropped and the pool hands back a fresh one
        reconnect: async () => {
            await SshSessions.getSftp(sshConfig);
        },
        isLost: looksLikeLostSession,
        context: { host: `${sshConfig.username}@${sshConfig.host}:${sshConfig.port}` },
    });

    /**
     * The pool is asked for the session on every call, inside the attempt: a retry has to get
     * the new session, not the one it already knows is dead.
     */
    const withSftp = <T>(label: string, target: string, run: (client: SFTPWrapper, done: Responder<T>) => void, timeoutMs?: number): Promise<T> => {
        return transport.run<T>(label, target, (done) => {
            SshSessions.getSftp(sshConfig).then(client => {
                ensureCurrent();
                run(client, done);
            }).catch(error => done(error as Error));
        }, timeoutMs);
    };

    return {
        async list(path: string): Promise<FileTreeEntry[]> {
            return withSftp<FileTreeEntry[]>("listing", path, (client, done) => {
                client.readdir(path, (error, entries) => {
                    if (error) {
                        done(error);
                        return;
                    }
                    done(null, (entries as unknown as SftpEntry[]).map(toEntry));
                });
            });
        },

        async read(path: string): Promise<Buffer> {
            return withSftp<Buffer>("read", path, (client, done) => {
                client.readFile(path, (error: Error | null | undefined, data: Buffer) => done(error || null, data));
            }, transport.transferTimeoutMs);
        },

        async download(path: string, localPath: string, onProgress?: OnProgress): Promise<void> {
            return withSftp<void>("download", path, (client, done) => {
                // fastGet streams in the background; `step` is how it reports progress
                client.fastGet(path, localPath, {
                    step: (transferred: number, _chunk: number, total: number) => onProgress?.(transferred, total),
                }, (error: Error | null | undefined) => done(error || null));
            }, transport.transferTimeoutMs);
        },

        async upload(localPath: string, path: string, onProgress?: OnProgress): Promise<void> {
            return withSftp<void>("upload", path, (client, done) => {
                client.fastPut(localPath, path, {
                    step: (transferred: number, _chunk: number, total: number) => onProgress?.(transferred, total),
                }, (error: Error | null | undefined) => done(error || null));
            }, transport.transferTimeoutMs);
        },

        async mkdir(path: string): Promise<void> {
            return withSftp<void>("create folder", path, (client, done) => {
                client.mkdir(path, (error: Error | null | undefined) => done(error || null));
            });
        },

        async removeFile(path: string): Promise<void> {
            return withSftp<void>("delete", path, (client, done) => {
                client.unlink(path, (error: Error | null | undefined) => done(error || null));
            });
        },

        async removeFolder(path: string): Promise<void> {
            return withSftp<void>("remove folder", path, (client, done) => {
                client.rmdir(path, (error: Error | null | undefined) => done(error || null));
            });
        },

        async freeSpace(path: string): Promise<number | undefined> {
            const stats = await withSftp<{ bavail?: number; frsize?: number; bsize?: number } | undefined>("free space", path, (client, done) => {
                const extension = (client as unknown as { ext_openssh_statvfs?: (path: string, callback: (error: unknown, stats?: unknown) => void) => void }).ext_openssh_statvfs;
                if (typeof extension !== "function") {
                    done(null, undefined);
                    return;
                }
                // not every server enables the extension; an error here only means "no answer"
                extension.call(client, path, (error, value) => done(null, error ? undefined : value as { bavail?: number; frsize?: number; bsize?: number }));
            });
            if (!stats || stats.bavail === undefined) {
                return undefined;
            }
            const blockSize = stats.frsize || stats.bsize || 1;
            return stats.bavail * blockSize;
        },
    };
}
