import { CodeCommand, ModelType } from "@/common/constants";
import { FileManager, FileModel } from "@/common/filesManager";
import { Util } from "@/common/util";
import { SmbClientLike, SmbConnection, SmbEntry, joinSmbPath } from "@/service/connect/smbConnection";
import { ConnectionManager } from "@/service/connectionManager";
import { Node } from "../interface/node";
import * as path from "path";
import * as vscode from "vscode";

/** What every SMB tree item shares: the connection of its connection node, and the client. */
export class SmbBaseNode extends Node {

    constructor(label: string) {
        super(label);
    }

    public async getSmbConnection(): Promise<SmbConnection> {
        return await ConnectionManager.getConnection(this.connectionNode()) as SmbConnection;
    }

    public async getClient(): Promise<ReturnType<SmbConnection["getClient"]>> {
        return (await this.getSmbConnection()).getClient();
    }

    /**
     * The node the connection is opened from. A top level SMB item is built with the stored
     * connection descriptor as its parent, and that descriptor is not a Node: passing it to
     * ConnectionManager threw "getConnectId is not a function" as soon as the tree expanded
     * an SMB connection. FTP had the same shape, and the same fix.
     */
    private connectionNode(): Node {
        if (!(this.parent instanceof Node)) {
            return this;
        }
        let node: Node = this.parent;
        while (node.parent instanceof Node) {
            node = node.parent;
        }
        return node;
    }

    /**
     * The entries of one folder. A failure is returned as the message the branch will show,
     * not as a dialog: a share with no access is a normal thing to click on.
     */
    protected async readEntries(path: string, showHidden: boolean): Promise<SmbEntry[]> {
        const connection = await this.getSmbConnection();
        const client = connection.getClient();
        const entries = await new Promise<SmbEntry[]>((resolve, reject) => {
            client.readdir(path, { stats: true }, (error, list) => (error ? reject(error) : resolve(list || [])));
        });
        const visible = entries.filter((entry) => entry && entry.name && entry.name !== "." && entry.name !== "..");
        return showHidden ? visible : visible.filter((entry) => !entry.name.startsWith("."));
    }

    /** The context value a folder uses; the connection node has its own. */
    protected get folderContext(): string {
        return ModelType.SMB_FOLDER;
    }

    /**
     * Where this item sits inside the share. The connection node is the root, a folder node
     * knows its own path, and the three actions below work for both.
     */
    protected get folderPath(): string {
        return "";
    }

    public newFile(): void {
        vscode.window.showInputBox({ prompt: vscode.l10n.t("File name") }).then(async (input) => {
            if (!input) {
                return;
            }
            try {
                const client = await this.getClient();
                const tempPath = await FileManager.record(`temp/${input}`, "", FileModel.WRITE);
                await writeFileFrom(client, joinSmbPath(this.folderPath, input), tempPath);
                vscode.commands.executeCommand(CodeCommand.Refresh);
            } catch (error) {
                vscode.window.showErrorMessage(`Create file failed: ${messageOf(error)}`);
            }
        });
    }

    public newFolder(): void {
        vscode.window.showInputBox({ prompt: vscode.l10n.t("Folder name") }).then(async (input) => {
            if (!input) {
                return;
            }
            try {
                const client = await this.getClient();
                await new Promise<void>((resolve, reject) => {
                    client.mkdir(joinSmbPath(this.folderPath, input), (error) => (error ? reject(error) : resolve()));
                });
                vscode.commands.executeCommand(CodeCommand.Refresh);
            } catch (error) {
                vscode.window.showErrorMessage(`Create folder failed: ${messageOf(error)}`);
            }
        });
    }

    public upload(): void {
        vscode.window.showOpenDialog({ canSelectFiles: true, canSelectMany: false, canSelectFolders: false, openLabel: "Select Upload Path" })
            .then(async (uri) => {
                if (!uri || !uri.length) {
                    return;
                }
                const sourcePath = uri[0].fsPath;
                const targetName = path.basename(sourcePath);
                const started = Date.now();
                vscode.window.showInformationMessage(`Start uploading ${targetName}.`);
                try {
                    const client = await this.getClient();
                    await writeFileFrom(client, joinSmbPath(this.folderPath, targetName), sourcePath);
                    vscode.window.showInformationMessage(`Upload ${targetName} success, cost time: ${Date.now() - started}ms`);
                    vscode.commands.executeCommand(CodeCommand.Refresh);
                } catch (error) {
                    vscode.window.showErrorMessage(`Upload failed: ${messageOf(error)}`);
                }
            });
    }

    /** The share is mounted per connection, so "copy the path" means the UNC path. */
    public copyName(): void {
        Util.copyToBoard(this.folderPath || "/");
    }
}

/** SMB writes through a stream; the whole file never sits in memory. */
export function writeFileFrom(client: SmbClientLike, targetPath: string, sourcePath: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        client.createWriteStream(targetPath, (error, stream) => {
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
                // the client closes the handle in both _final and _destroy, so the second close
                // reports STATUS_FILE_CLOSED for a file that is already written and closed
                if (finished || /STATUS_FILE_CLOSED/.test(streamError.message)) {
                    resolve();
                    return;
                }
                reject(streamError);
            });
            require("fs").createReadStream(sourcePath).pipe(stream);
        });
    });
}

export function messageOf(error: unknown): string {
    return (error as { message?: string } | undefined)?.message || String(error);
}
