import * as vscode from "vscode";

/**
 * One entry of a directory listing, in the shape every file tree draws.
 *
 * The three trees used to hand their own shapes around - an FTP ListingElement, an SMB stats
 * object, an ssh2 FileEntry - and each of them answered "is this a folder?" differently.
 */
export interface FileTreeEntry {
    name: string;
    isDirectory: boolean;
    size: number;
    mtime?: Date;
    /** A symlink is shown but not followed: opening it would read whatever it points at. */
    isLink?: boolean;
}

/**
 * What a file tree needs from its transport: list a directory, move bytes, make and remove
 * entries. FTP, SMB and SFTP all fit, and a new share type only has to implement this.
 *
 * Paths are absolute and already in the client's own convention - the profile's `join` and
 * `rootPath` built them - so an adapter never has to guess where it is.
 */
export interface FileTreeClient {
    list(path: string): Promise<FileTreeEntry[]>;
    /** The whole file, for "open in editor". The caller enforces the size cap. */
    read(path: string): Promise<Buffer>;
    /** Stream to disk, reporting bytes so a progress notification can move. */
    download(path: string, localPath: string, onProgress?: (transferred: number, total: number) => void): Promise<void>;
    /** Stream from disk, creating or replacing the entry. */
    upload(localPath: string, path: string, onProgress?: (transferred: number, total: number) => void): Promise<void>;
    mkdir(path: string): Promise<void>;
    removeFile(path: string): Promise<void>;
    /** Remove one empty folder; the tree empties it first, one entry at a time. */
    removeFolder(path: string): Promise<void>;
    /**
     * Free bytes where `path` would be written, when the transport can ask the server.
     * SFTP can, through an OpenSSH extension; FTP and SMB have no portable way to ask, so
     * they leave this out and an upload goes ahead without a check.
     */
    freeSpace?(path: string): Promise<number | undefined>;
}

/**
 * Everything that differs between the share types: the context values the menus key on, the
 * root of the tree, and how a child path is spelled. The paths are the part that used to
 * drift - FTP kept a trailing slash, SMB had none, SSH concatenated the parent name.
 */
export interface FileTreeProfile {
    /** Context value of the connection node, and of a folder and a file below it. */
    connectionContext: string;
    folderContext: string;
    fileContext: string;
    linkContext: string;
    /** Absolute path of the tree root, in the client's convention. */
    rootPath: string;
    /** Child path, in the client's convention. */
    join(parentPath: string, name: string): string;
}

/** A file tree that failed, said in one line: the branch shows this instead of an empty list. */
export function messageOf(error: unknown): string {
    if (error instanceof Error) {
        return error.message;
    }
    const message = (error as { message?: string } | undefined)?.message;
    return message || String(error);
}

/** The one sentence a failed action gets, so every tree reports the same way. */
export function failureText(action: string, error: unknown): string {
    return vscode.l10n.t("{0} failed: {1}", action, messageOf(error));
}
