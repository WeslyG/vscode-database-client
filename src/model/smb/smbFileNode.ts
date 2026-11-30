import { CodeCommand, ModelType } from "@/common/constants";
import { FileManager, FileModel } from "@/common/filesManager";
import { Util } from "@/common/util";
import { fileIconFor } from "@/model/fileIcon";
import { SmbEntry, joinSmbPath, removeSmbFile } from "@/service/connect/smbConnection";
import { createWriteStream } from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { TreeItemCollapsibleState } from "vscode";
import { formatBytes } from "@/common/formatBytes";
import { Node } from "../interface/node";
import { SmbBaseNode } from "./smbBaseNode";

const MAX_OPEN_BYTES = 10 * 1024 * 1024;

/** One file in the share: it opens into an editor tab, downloads, or is deleted. */
export class SmbFileNode extends SmbBaseNode {
    public contextValue: string = ModelType.SMB_FILE;
    public readonly fullPath: string;

    constructor(
        readonly name: string,
        readonly parent: Node,
        private readonly entry: SmbEntry,
        parentPath: string,
    ) {
        super(name);
        this.init(parent);
        this.fullPath = joinSmbPath(parentPath, name);
        this.collapsibleState = TreeItemCollapsibleState.None;
        this.description = formatBytes(this.entry?.size || 0);
        this.iconPath = fileIconFor(name);
        this.command = {
            command: "dbclient.ssh.file.open",
            arguments: [this],
            title: vscode.l10n.t("Open File"),
        };
    }

    public async getChildren(): Promise<Node[]> {
        return [];
    }

    public async open(): Promise<void> {
        const size = this.entry?.size || 0;
        if (size > MAX_OPEN_BYTES) {
            vscode.window.showErrorMessage(vscode.l10n.t("File size except 10 MB, not support open!"));
            return;
        }
        const extName = path.extname(this.name).toLowerCase();
        if ([".gz", ".exe", ".7z", ".jar", ".bin", ".tar"].includes(extName)) {
            vscode.window.showErrorMessage(vscode.l10n.t(`Not support open {0} file!`, extName));
            return;
        }
        try {
            const client = await this.getClient();
            const data = await new Promise<Buffer>((resolve, reject) => {
                client.readFile(this.fullPath, (error, content) => (error ? reject(error) : resolve(content || Buffer.alloc(0))));
            });
            const tempPath = await FileManager.record(`temp/smb/${this.name}`, data.toString("utf8"), FileModel.WRITE);
            await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(tempPath));
        } catch (error) {
            vscode.window.showErrorMessage(`Open file failed: ${messageOf(error)}`);
        }
    }

    public download(): void {
        const extName = path.extname(this.name).replace(".", "");
        vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(this.name),
            filters: extName ? { Type: [extName] } : undefined,
            saveLabel: "Select Download Path",
        }).then(async (uri) => {
            if (!uri) {
                return;
            }
            try {
                const client = await this.getClient();
                await vscode.window.withProgress({
                    location: vscode.ProgressLocation.Notification,
                    title: vscode.l10n.t(`Start downloading {0}`, this.fullPath),
                    cancellable: true,
                }, (progress, token) => new Promise<void>((resolve, reject) => {
                    client.createReadStream(this.fullPath, {}, (error, stream) => {
                        if (error || !stream) {
                            reject(error || new Error("SMB did not open a stream."));
                            return;
                        }
                        const total = this.entry?.size || 0;
                        let written = 0;
                        const out = createWriteStream(uri.fsPath);
                        token.onCancellationRequested(() => {
                            out.destroy();
                            (stream as unknown as { destroy?: () => void }).destroy?.();
                            resolve();
                        });
                        stream.on("data", (chunk: Buffer) => {
                            written += chunk.length;
                            progress.report({
                                increment: total ? (chunk.length / total) * 100 : 0,
                                message: total ? formatBytes(Math.max(total - written, 0)) : "",
                            });
                        });
                        stream.on("error", (streamError: Error) => reject(streamError));
                        out.on("error", (writeError: Error) => reject(writeError));
                        out.on("close", () => resolve());
                        stream.pipe(out);
                    });
                }));
                const action = await vscode.window.showInformationMessage(
                    vscode.l10n.t(`Download {0} success.`, this.fullPath),
                    "Open",
                );
                if (action) {
                    await vscode.commands.executeCommand("vscode.open", uri);
                }
            } catch (error) {
                vscode.window.showErrorMessage(`Download failed: ${messageOf(error)}`);
            }
        });
    }

    public delete(): void {
        Util.confirm(vscode.l10n.t("Delete the file {0}?", this.fullPath), async () => {
            try {
                const client = await this.getClient();
                await removeSmbFile(client, this.fullPath);
                vscode.commands.executeCommand(CodeCommand.Refresh);
            } catch (error) {
                vscode.window.showErrorMessage(`Delete failed: ${messageOf(error)}`);
            }
        });
    }

    public copyName(): void {
        Util.copyToBoard(this.fullPath);
    }
}

function messageOf(error: unknown): string {
    return (error as { message?: string } | undefined)?.message || String(error);
}
