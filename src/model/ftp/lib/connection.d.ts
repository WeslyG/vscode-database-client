/**
 * The vendored FTP client (connection.js) ships without declarations.
 * Only the surface used by the model layer is declared here.
 */
export interface ListingElement {
    name: string;
    type: string;
    size: number;
}

export interface FtpClient {
    connect(options: {
        host: string;
        port: number;
        user: string;
        password?: string;
        encoding: string;
        secure: boolean;
        connTimeout: number;
        pasvTimeout?: number;
    }): void;
    on(event: "ready", listener: () => void): void;
    on(event: "error", listener: (err: Error) => void): void;
    on(event: "close", listener: () => void): void;
    list(path: string, callback: (err: Error | null, list: ListingElement[]) => void): void;
    get(path: string, callback: (err: Error | null, stream: NodeJS.ReadableStream) => void): void;
    /** a local path or a readable stream: the implementation stores either one */
    put(localPath: string | NodeJS.ReadableStream, remotePath: string, callback: (err: Error | null) => void): void;
    mkdir(path: string, callback: (err: Error | null) => void): void;
    rmdir(path: string, callback: (err: Error | null) => void): void;
    delete(path: string, callback: (err: Error | null) => void): void;
    end(): void;
}
