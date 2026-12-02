import { createReadStream, createWriteStream } from "fs";
import { Console } from "@/common/Console";
import * as Client from "@/model/ftp/lib/connection";
import { FTPConnection } from "@/service/connect/ftpConnection";
import { FileTreeClient, FileTreeEntry, FileTreeProfile, messageOf } from "./fileTree";
import { createTransport, localFileSize } from "./transport";

/** How a transfer reports its bytes: the progress notification draws them. */
type OnProgress = (transferred: number, total: number) => void;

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

/** A command with a one-line answer has no reason to take as long as a listing. */
export const FTP_COMMAND_TIMEOUT_MS = 15000;
/** A transfer is limited by the link, not by the server's attention: give it room. */
export const FTP_TRANSFER_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * An FTP server that dropped the control connection answers nothing at all: the library leaves
 * the command in its queue and the callback never runs. Both a timeout and the socket closing
 * mean the same thing here, and both are worth one fresh login.
 */
const LOST_SESSION = /no answer within|server closed the session|server closed the connection/i;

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
    const client = () => connection.getClient() as Client.FtpClient;

    const transport = createTransport({
        name: "ftp",
        session: connection,
        connectKey,
        commandTimeoutMs: FTP_COMMAND_TIMEOUT_MS,
        transferTimeoutMs: FTP_TRANSFER_TIMEOUT_MS,
        reconnect: () => new Promise<void>((resolve, reject) => {
            connection.connect((error) => (error ? reject(error) : resolve()));
        }),
        isLost: (error) => LOST_SESSION.test(messageOf(error)),
        context: { host: connection.target() },
    });

    /** SIZE asks about the file itself; a listing of the parent was a whole directory read. */
    const sizeOf = async (path: string): Promise<number> => {
        if (typeof client().size !== "function") {
            return 0;
        }
        try {
            return await transport.attempt<number>("size", path, (done) => {
                client().size?.(path, (error, size) => done(error || null, Number(size) || 0));
            });
        } catch (error) {
            // the total is a nicety: a server that will not answer it must not stop the transfer
            Console.info(`ftp size ${path}: ${messageOf(error)}; the transfer goes on without a total`);
            return 0;
        }
    };

    return {
        async list(path: string): Promise<FileTreeEntry[]> {
            const items = await transport.run<Client.ListingElement[]>("listing", path, (done) => {
                client().list(path, (error, items) => done(error, items || []));
            });
            // the parser leaves device files without a name, and one of those in /dev was
            // enough to throw out of the whole branch
            return items.filter((item) => item && item.name).map(toEntry);
        },

        async read(path: string): Promise<Buffer> {
            return transport.run<Buffer>("read", path, (done) => {
                client().get(path, (error, stream) => {
                    if (error) {
                        done(error);
                        return;
                    }
                    const chunks: Buffer[] = [];
                    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
                    stream.on("error", (streamError: Error) => done(streamError));
                    stream.on("end", () => done(null, Buffer.concat(chunks)));
                });
            }, transport.transferTimeoutMs);
        },

        async download(path: string, localPath: string, onProgress?: OnProgress): Promise<void> {
            const size = await sizeOf(path);
            return transport.run<void>("download", path, (done) => {
                client().get(path, (error, stream) => {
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
            }, transport.transferTimeoutMs);
        },

        async upload(localPath: string, path: string, onProgress?: OnProgress): Promise<void> {
            const total = await localFileSize(localPath);
            // STOR replaces the file, so repeating an upload after a lost connection is harmless
            // - and that is exactly the case where the user saw a new file never appear
            return transport.run<void>("upload", path, (done) => {
                // a fresh stream per attempt: a retry cannot rewind the one already sent
                const source = createReadStream(localPath);
                let transferred = 0;
                source.on("data", (chunk: string | Buffer) => {
                    transferred += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
                    onProgress?.(transferred, total);
                });
                source.on("error", (streamError: Error) => done(streamError));
                client().put(source, path, (error) => done(error));
            }, transport.transferTimeoutMs);
        },

        async mkdir(path: string): Promise<void> {
            return transport.run<void>("create folder", path, (done) => {
                client().mkdir(path, (error) => done(error));
            });
        },

        async removeFile(path: string): Promise<void> {
            return transport.run<void>("delete", path, (done) => {
                client().delete(path, (error) => done(error));
            });
        },

        async removeFolder(path: string): Promise<void> {
            return transport.run<void>("remove folder", path, (done) => {
                client().rmdir(path, (error) => done(error));
            });
        },
    };
}
