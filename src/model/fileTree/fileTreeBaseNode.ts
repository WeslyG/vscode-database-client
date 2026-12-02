import { CodeCommand, isConnectionContext } from "@/common/constants";
import { checkSpace, isLargeTransfer } from "@/common/diskSpace";
import { formatBytes } from "@/common/formatBytes";
import { fileIconFor } from "@/model/fileIcon";
import { FileManager, FileModel } from "@/common/filesManager";
import { Util } from "@/common/util";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { TreeItemCollapsibleState } from "vscode";
import { Node } from "../interface/node";
import { InfoNode } from "../other/infoNode";
import { FileTreeClient, FileTreeEntry, FileTreeProfile, messageOf } from "./fileTree";
import { Console } from "@/common/Console";
import { Progress } from "@/common/progress";

/**
 * The part every file tree shares: where its connection is, how a listing becomes tree items,
 * and the four actions a share has - new file, new folder, upload, delete - plus copying the
 * host and the path.
 *
 * The transport is a FileTreeClient; FTP, SMB and SFTP each provide one. A new share type is
 * a client, a profile (context values and path spelling) and a connection node, and it gets
 * the rest - sorting, hidden files, empty and failed folders, messages - from here.
 */
export abstract class FileTreeBaseNode extends Node {

    /** Set by the folder and file nodes; the connection node answers it through `profile`. */
    protected isFolder = false;

    /**
     * Hangs this item under its parent. Node.init copies the connection fields but not the
     * link upwards, and the tree walks that link to find the connection.
     */
    protected attachTo(parent: Node): void {
        this.parent = parent;
        this.init(parent);
    }

    /**
     * Context values and path spelling of this tree, taken from its connection node: a folder
     * deep in the tree knows nothing about its type, and asking the root keeps one copy.
     */
    public get profile(): FileTreeProfile {
        return this.treeRoot().ownProfile;
    }

    /** The profile as declared by the connection node itself. */
    protected get ownProfile(): FileTreeProfile {
        throw new Error("only the connection node of a file tree knows its profile");
    }

    /** The transport, built by the connection node. */
    protected async openClient(): Promise<FileTreeClient> {
        throw new Error("only the connection node of a file tree can open its client");
    }

    public async getClient(): Promise<FileTreeClient> {
        return this.treeRoot().openClient();
    }

    /** Where this item sits in the tree, in the client's convention. */
    public get folderPath(): string {
        return this.profile.rootPath;
    }

    /** The root of this tree: the connection node, found by walking up. */
    private treeRoot(): FileTreeBaseNode {
        // the walk cannot ask the profile where it is - that is the question being answered -
        // so it uses the connection context values, which are known without it
        if (this.parent instanceof FileTreeBaseNode && !isConnectionContext(this.contextValue)) {
            return this.parent.treeRoot();
        }
        return this;
    }

    // --- listing -------------------------------------------------------------------------

    /**
     * The children of a folder, folders first and each group sorted by name. A folder that
     * cannot be read says why in its own branch: a share without access is a normal thing to
     * click on, not a reason to break the tree.
     */
    protected async listChildren(folderPath: string): Promise<Node[]> {
        let entries: FileTreeEntry[];
        try {
            const client = await this.getClient();
            // a folder with tens of thousands of entries takes long enough to need a sign of
            // life; a normal one answers before the bar would appear
            entries = await Progress.run(
                vscode.l10n.t("Reading {0}…", folderPath),
                () => client.list(folderPath),
                { delayMs: 400 },
            );
        } catch (error) {
            // the row says why inline; this puts the same reason where every other error goes,
            // so it is not lost the moment the branch is collapsed
            Console.reportError(error, vscode.l10n.t("Cannot read {0}", folderPath));
            return [new InfoNode(messageOf(error))];
        }
        const visible = this.showHidden ? entries : entries.filter((entry) => !entry.name.startsWith("."));
        const nodes = visible.map((entry) => this.entryNode(entry, folderPath));
        const byLabel = (left: Node, right: Node) => String(left.label).localeCompare(String(right.label));
        const folders = nodes.filter((node) => node instanceof FileTreeFolderNode).sort(byLabel);
        const files = nodes.filter((node) => !(node instanceof FileTreeFolderNode)).sort(byLabel);
        if (!folders.length && !files.length) {
            return [new InfoNode(vscode.l10n.t("There are no files in this folder."))];
        }
        return [...folders, ...files];
    }

    private entryNode(entry: FileTreeEntry, folderPath: string): Node {
        if (entry.isDirectory) {
            return this.createFolderNode(entry, folderPath);
        }
        return new FileTreeFileNode(entry.name, this, entry, folderPath);
    }

    /** A share type with folder actions of its own - SSH opens a terminal - overrides this. */
    protected createFolderNode(entry: FileTreeEntry, folderPath: string): FileTreeFolderNode {
        return new FileTreeFolderNode(entry.name, this, entry, folderPath);
    }

    // --- the four actions ----------------------------------------------------------------

    public newFile(): void {
        vscode.window.showInputBox({ prompt: vscode.l10n.t("File name") }).then(async (name) => {
            if (!name) {
                return;
            }
            try {
                const client = await this.getClient();
                // an empty file on disk is the cheapest thing to upload, and it goes through
                // the same stream as a real one
                const tempPath = await FileManager.record(`temp/${name}`, "", FileModel.WRITE);
                await client.upload(tempPath, this.profile.join(this.folderPath, name));
                vscode.commands.executeCommand(CodeCommand.Refresh);
            } catch (error) {
                Console.reportError(error, vscode.l10n.t("Create file failed"));
            }
        });
    }

    public newFolder(): void {
        vscode.window.showInputBox({ prompt: vscode.l10n.t("Folder name") }).then(async (name) => {
            if (!name) {
                return;
            }
            try {
                const client = await this.getClient();
                await client.mkdir(this.profile.join(this.folderPath, name));
                vscode.commands.executeCommand(CodeCommand.Refresh);
            } catch (error) {
                Console.reportError(error, vscode.l10n.t("Create folder failed"));
            }
        });
    }

    public upload(): void {
        vscode.window.showOpenDialog({
            canSelectFiles: true,
            canSelectMany: false,
            canSelectFolders: false,
            openLabel: vscode.l10n.t("Select Upload Path"),
        }).then(async (picked) => {
            if (!picked || !picked.length) {
                return;
            }
            const sourcePath = picked[0].fsPath;
            const name = path.basename(sourcePath);
            const targetPath = this.profile.join(this.folderPath, name);
            const size = await fileSize(sourcePath);
            if (isLargeTransfer(size)) {
                const go = await vscode.window.showWarningMessage(
                    vscode.l10n.t("Upload {0} ({1})? It will take a while.", name, formatBytes(size!)),
                    { modal: true },
                    vscode.l10n.t("Upload"),
                );
                if (!go) {
                    return;
                }
            }
            const started = Date.now();
            try {
                const client = await this.getClient();
                // a server that can say how much room it has gets asked; FTP and SMB cannot,
                // and their upload is left to fail on the server's own error
                const remote = client.freeSpace && size ? await client.freeSpace(path.dirname(targetPath)) : undefined;
                if (remote !== undefined && size !== undefined && remote < size) {
                    vscode.window.showErrorMessage(vscode.l10n.t(
                        "Not enough space on the server for {0}: {1} needed, {2} free.",
                        name,
                        formatBytes(size),
                        formatBytes(remote),
                    ));
                    return;
                }
                Console.detail("upload", { from: sourcePath, to: targetPath, size, connection: this.getConnectId() });
                await Progress.runTransfer(
                    size
                        ? vscode.l10n.t("Uploading {0} ({1})", name, formatBytes(size))
                        : vscode.l10n.t("Uploading {0}", name),
                    (report) => client.upload(sourcePath, targetPath, report),
                    { delayMs: 300 },
                );
                vscode.window.showInformationMessage(vscode.l10n.t("Upload {0} success, cost time: {1} ms", name, String(Date.now() - started)));
                vscode.commands.executeCommand(CodeCommand.Refresh);
            } catch (error) {
                Console.reportError(error, vscode.l10n.t("Upload failed"));
            }
        });
    }

    public delete(): void {
        const target = this.folderPath || this.profile.rootPath;
        const question = this.isFolder
            ? vscode.l10n.t("Delete {0} and everything in it?", target)
            : vscode.l10n.t("Delete the file {0}?", target);
        Util.confirm(question, async () => {
            try {
                const client = await this.getClient();
                if (this.isFolder) {
                    await removeFolderRecursively(client, this.profile, this.folderPath);
                } else {
                    await client.removeFile(this.folderPath);
                }
                vscode.commands.executeCommand(CodeCommand.Refresh);
            } catch (error) {
                Console.reportError(error, vscode.l10n.t("Delete failed"));
            }
        });
    }

    // --- clipboard -----------------------------------------------------------------------

    /** "Copy host" copies the host, as the command name says. */
    public copyIP(): void {
        Util.copyToBoard(this.usingSSH && this.ssh ? this.ssh.host : this.host);
    }

    /** "Copy path" copies where the item sits, which for a share is its UNC path. */
    public copyName(): void {
        Util.copyToBoard(this.folderPath || this.profile.rootPath);
    }

}

/**
 * SMB and FTP refuse to remove a folder that still has something in it, and none of the three
 * has a recursive delete, so the tree empties the folder itself, depth first.
 */
export async function removeFolderRecursively(client: FileTreeClient, profile: FileTreeProfile, folderPath: string): Promise<void> {
    const entries = await client.list(folderPath);
    for (const entry of entries) {
        const childPath = profile.join(folderPath, entry.name);
        if (entry.isDirectory) {
            await removeFolderRecursively(client, profile, childPath);
        } else {
            await removeEntry(client, folderPath, entry.name, () => client.removeFile(childPath));
        }
    }
    try {
        await client.removeFolder(folderPath);
    } catch (error) {
        // a folder that cannot be listed any more is already gone; one that still lists is
        // a real failure, and saying so is the point
        const stillThere = await client.list(folderPath).then(() => true, () => false);
        if (stillThere) {
            throw error;
        }
    }
}

/** The local size of a file, or undefined when the stat fails. */
async function fileSize(localPath: string): Promise<number | undefined> {
    try {
        const stats = await fs.promises.stat(localPath);
        return stats.isFile() ? stats.size : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Runs one delete and treats "it is not there" as done: a share hands out listings that are a
 * moment old, and a delete that aborts on the first already-deleted entry leaves the folder
 * half emptied and impossible to remove.
 */
async function removeEntry(client: FileTreeClient, folderPath: string, name: string, remove: () => Promise<void>): Promise<void> {
    try {
        await remove();
    } catch (error) {
        const now = await client.list(folderPath);
        if (now.some((entry) => entry.name === name)) {
            throw error;
        }
    }
}

/** The context value an entry of this tree gets, without building the node. */
export function contextOfEntry(profile: FileTreeProfile, entry: FileTreeEntry): string {
    if (entry.isLink) {
        return profile.linkContext;
    }
    return entry.isDirectory ? profile.folderContext : profile.fileContext;
}

/** A folder of any file tree: it knows its name, its entry and the path of its parent. */
export class FileTreeFolderNode extends FileTreeBaseNode {
    public contextValue: string;
    public iconPath: string | vscode.ThemeIcon = new vscode.ThemeIcon("folder");
    public readonly entry: FileTreeEntry;
    public readonly parentPath: string;
    protected isFolder = true;

    constructor(name: string, parent: Node, entry: FileTreeEntry, parentPath: string) {
        super(name);
        // TreeItem keeps the label; `name` is what the paths are built from
        this.name = name;
        this.attachTo(parent);
        this.entry = entry;
        this.parentPath = parentPath;
        this.contextValue = this.profile.folderContext;
        this.collapsibleState = TreeItemCollapsibleState.Collapsed;
        // the date is what a person looks for in a share; the size of a folder means nothing
        this.description = entry.mtime ? entry.mtime.toISOString().slice(0, 10) : "";
    }

    public get folderPath(): string {
        return this.profile.join(this.parentPath, String(this.name));
    }

    async getChildren(): Promise<Node[]> {
        return this.listChildren(this.folderPath);
    }
}

/**
 * A file of any file tree. Opening reads the whole file into a temp path and hands it to the
 * editor; downloading streams it wherever the person points the save dialog.
 */
export class FileTreeFileNode extends FileTreeBaseNode {
    public contextValue: string;
    public readonly entry: FileTreeEntry;
    public readonly parentPath: string;

    /** Files above this are not worth opening in a tab; the editor would freeze. */
    public static readonly MAX_OPEN_BYTES = 10 * 1024 * 1024;
    /** Archives and binaries have nothing to show in a text tab. */
    private static readonly CLOSED_EXTENSIONS = [".gz", ".exe", ".7z", ".jar", ".bin", ".tar"];

    constructor(name: string, parent: Node, entry: FileTreeEntry, parentPath: string) {
        super(name);
        // TreeItem keeps the label; `name` is what the paths are built from
        this.name = name;
        this.attachTo(parent);
        this.entry = entry;
        this.parentPath = parentPath;
        this.contextValue = entry.isLink ? this.profile.linkContext : this.profile.fileContext;
        this.collapsibleState = TreeItemCollapsibleState.None;
        this.description = formatBytes(entry.size);
        this.iconPath = entry.isLink ? new vscode.ThemeIcon("link") : fileIconFor(name);
        if (!entry.isLink) {
            this.command = {
                command: "dbclient.ssh.file.open",
                arguments: [this],
                title: vscode.l10n.t("Open File"),
            };
        }
    }

    public get folderPath(): string {
        return this.profile.join(this.parentPath, String(this.name));
    }

    public async getChildren(): Promise<Node[]> {
        return [];
    }

    public async open(): Promise<void> {
        if (this.entry.size > FileTreeFileNode.MAX_OPEN_BYTES) {
            vscode.window.showErrorMessage(vscode.l10n.t(
                "{0} is {1}; opening more than {2} in a tab would freeze the editor. Download it instead.",
                String(this.name),
                formatBytes(this.entry.size),
                formatBytes(FileTreeFileNode.MAX_OPEN_BYTES),
            ));
            return;
        }
        const extension = path.extname(String(this.name)).toLowerCase();
        if (FileTreeFileNode.CLOSED_EXTENSIONS.includes(extension)) {
            vscode.window.showErrorMessage(vscode.l10n.t(`Not support open {0} file!`, extension));
            return;
        }
        try {
            const client = await this.getClient();
            // a file just under the open limit is still megabytes over a slow link
            const content = await Progress.run(
                vscode.l10n.t("Opening {0} ({1})", String(this.name), formatBytes(this.entry.size)),
                () => client.read(this.folderPath),
                { delayMs: 300 },
            );
            // the editor needs a real file, and FileManager keeps temp paths out of the way
            const tempPath = await FileManager.record(`temp/${String(this.name)}`, content.toString("utf8"), FileModel.WRITE);
            await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(tempPath));
        } catch (error) {
            Console.reportError(error, vscode.l10n.t("Open file failed"));
        }
    }

    public download(): void {
        const extension = path.extname(String(this.name)).replace(".", "");
        vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(String(this.name)),
            filters: extension ? { Type: [extension] } : undefined,
            saveLabel: vscode.l10n.t("Select Download Path"),
        }).then(async (target) => {
            if (!target) {
                return;
            }
            const total = this.entry.size;
            if (isLargeTransfer(total)) {
                const go = await vscode.window.showWarningMessage(
                    vscode.l10n.t("Download {0} ({1})? It will take a while.", this.folderPath, formatBytes(total)),
                    { modal: true },
                    vscode.l10n.t("Download"),
                );
                if (!go) {
                    return;
                }
            }
            // the size is known before the first byte: a transfer that dies at 97% because
            // the disk filled up is the one failure the caller could have been told about
            const space = await checkSpace(path.dirname(target.fsPath), total);
            if (!space.ok) {
                vscode.window.showErrorMessage(vscode.l10n.t(
                    "Not enough space for {0}: {1} needed, {2} free.",
                    path.basename(target.fsPath),
                    formatBytes(space.required),
                    formatBytes(space.free || 0),
                ));
                return;
            }
            try {
                const client = await this.getClient();
                // the transports stream, but none of them can be stopped halfway: a cancel
                // button that does nothing is worse than no button, so the bar only reports
                Console.detail("download", { from: this.folderPath, to: target.fsPath, size: total, connection: this.getConnectId() });
                await Progress.runTransfer(
                    vscode.l10n.t("Downloading {0} ({1})", path.basename(this.folderPath), formatBytes(total)),
                    (report) => client.download(this.folderPath, target.fsPath, report),
                    { delayMs: 300 },
                );
                const action = await vscode.window.showInformationMessage(
                    vscode.l10n.t("Download {0} success.", this.folderPath),
                    "Open",
                );
                if (action) {
                    await vscode.commands.executeCommand("vscode.open", target);
                }
            } catch (error) {
                Console.reportError(error, vscode.l10n.t("Download failed"));
            }
        });
    }
}
