import { CodeCommand, ModelType } from "@/common/constants";
import { Util } from "@/common/util";
import { SmbClientLike, SmbEntry, joinSmbPath, removeSmbFile } from "@/service/connect/smbConnection";
import { Node } from "../interface/node";
import * as vscode from "vscode";
import { SmbBaseNode, messageOf } from "./smbBaseNode";
import { InfoNode } from "../other/infoNode";
import { SmbFileNode } from "./smbFileNode";

/**
 * A folder inside the share. The connection node is the root of the same tree, and the
 * actions it shares - new file, new folder, upload - live in the base node.
 */
export class SmbFolderNode extends SmbBaseNode {
    public contextValue: string = ModelType.SMB_FOLDER;
    public iconPath: string | vscode.ThemeIcon = new vscode.ThemeIcon("folder");
    /** Path inside the share, without a leading separator. */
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
        this.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        this.description = this.entry?.mtime ? this.entry.mtime.toISOString().slice(0, 10) : "";
    }

    protected get folderPath(): string {
        return this.fullPath;
    }

    async getChildren(): Promise<Node[]> {
        try {
            const entries = await this.readEntries(this.fullPath, this.showHidden === true);
            return SmbFolderNode.build(entries, this, this.fullPath);
        } catch (error) {
            return [new InfoNode(messageOf(error))];
        }
    }

    /**
     * Entries to tree items, folders first. The connection node is the root of the share and
     * calls this for its own children, so the order and the hidden-file rule live in one
     * place.
     */
    public static build(entries: SmbEntry[], parent: Node, parentPath: string): Node[] {
        const byLabel = (left: Node, right: Node) => String(left.label).localeCompare(String(right.label));
        const folders = entries
            .filter((entry) => entry.isDirectory())
            .map((entry) => new SmbFolderNode(entry.name, parent, entry, parentPath));
        const files = entries
            .filter((entry) => !entry.isDirectory())
            .map((entry) => new SmbFileNode(entry.name, parent, entry, parentPath));
        if (!folders.length && !files.length) {
            return [new InfoNode("This folder is empty.")];
        }
        return [...folders.sort(byLabel), ...files.sort(byLabel)];
    }

    public delete(): void {
        Util.confirm(vscode.l10n.t("Delete the folder {0} and everything in it?", this.fullPath || "/"), async () => {
            try {
                const client = await this.getClient();
                await removeRecursively(client, this.fullPath);
                vscode.commands.executeCommand(CodeCommand.Refresh);
            } catch (error) {
                vscode.window.showErrorMessage(`Delete failed: ${messageOf(error)}`);
            }
        });
    }
}

/** SMB deletes one entry at a time, and refuses a folder that still has something in it. */
export async function removeRecursively(client: SmbClientLike, folderPath: string): Promise<void> {
    const entries = await new Promise<SmbEntry[]>((resolve, reject) => {
        client.readdir(folderPath, { stats: true }, (error: Error | null, list?: SmbEntry[]) => (error ? reject(error) : resolve(list || [])));
    });
    for (const entry of entries) {
        if (!entry || !entry.name || entry.name === "." || entry.name === "..") {
            continue;
        }
        const childPath = joinSmbPath(folderPath, entry.name);
        if (entry.isDirectory()) {
            await removeRecursively(client, childPath);
        } else {
            await removeSmbFile(client, childPath);
        }
    }
    await new Promise<void>((resolve, reject) => {
        client.rmdir(folderPath, (error: Error | null) => (error ? reject(error) : resolve()));
    });
}

