import { ModelType } from "@/common/constants";
import { FileManager, FileModel } from "@/common/filesManager";
import { Console } from "@/common/Console";
import { Util } from "@/common/util";
import { Node } from "@/model/interface/node";
import * as vscode from "vscode";
import { EtcdBaseNode } from "./etcdBaseNode";
import { childEntriesOf, etcdBaseOf } from "./etcdTree";
import { exceedsPreviewLimit, labelFromPath, previewFileName } from "@/model/valuePreview";


/**
 * One item of the etcd keyspace. etcd keys are flat strings such as `/app/config/db`, so the
 * tree is built from the segments: everything before the last slash is a folder, the last
 * segment is the key. A path can be both - etcd allows a value at `/app` and keys under
 * `/app/` - so an item is a leaf when a value is stored at its path, and expandable when
 * anything is stored below it.
 */
export class EtcdKeyNode extends EtcdBaseNode {
    public contextValue: string = ModelType.ETCD_KEY;
    public iconPath: string | vscode.ThemeIcon = new vscode.ThemeIcon("symbol-field");

    constructor(
        public readonly keyPath: string,
        private readonly leaf: boolean,
        readonly parent: Node,
        private readonly note?: string,
    ) {
        super(labelFromPath(keyPath));
        this.init(parent);
        this.label = labelFromPath(keyPath);
        this.tooltip = note ? `${keyPath}\n${note}` : keyPath;
        this.description = note || "";
        this.collapsibleState = leaf ? vscode.TreeItemCollapsibleState.None : vscode.TreeItemCollapsibleState.Collapsed;
        this.command = {
            command: "dbclient.etcd.key.open",
            arguments: [this],
            title: vscode.l10n.t("Open etcd Value"),
        };
    }

    async getChildren(): Promise<Node[]> {
        try {
            const connection = await this.getEtcdConnection();
            const keys = await connection.list(this.keyPath);
            const base = etcdBaseOf(this.keyPath);
            // one level of children: the next segment of every key under this path, sorted, with
            // a name that is both a value and a prefix drawn as a folder
            return childEntriesOf(this.keyPath, keys)
                .map((entry) => new EtcdKeyNode(`${base}${entry.name}`, entry.isLeaf, this));
        } catch (error) {
            return this.infoOnError("List etcd keys", error);
        }
    }

    public async open(): Promise<void> {
        try {
            const connection = await this.getEtcdConnection();
            const value = await connection.get(this.keyPath);
            if (!value) {
                vscode.window.showInformationMessage(vscode.l10n.t("No value is stored at {0}.", this.keyPath));
                return;
            }
            if (exceedsPreviewLimit(Buffer.byteLength(value.value, "utf8"))) {
                vscode.window.showErrorMessage(vscode.l10n.t("This etcd value is larger than 1 MB and cannot be opened."));
                return;
            }
            const fileName = previewFileName(labelFromPath(this.keyPath) || "value", value.value);
            const tempPath = await FileManager.record(`temp/etcd/${fileName}`, value.value, FileModel.WRITE);
            await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(tempPath));
        } catch (error) {
            Console.reportError(error, vscode.l10n.t("Open etcd value failed"));
        }
    }

    /** Writes a new value under this key, creating it if it is not there. */
    public async put(): Promise<void> {
        const value = await vscode.window.showInputBox({
            prompt: vscode.l10n.t("Value to store at {0}", this.keyPath),
            value: "",
        });
        if (value === undefined) {
            return;
        }
        try {
            const connection = await this.getEtcdConnection();
            await connection.put(this.keyPath, value);
            this.provider?.reload(this.parent || this);
            vscode.window.showInformationMessage(vscode.l10n.t("Value written to {0}.", this.keyPath));
        } catch (error) {
            Console.reportError(error, vscode.l10n.t("Write to etcd failed"));
        }
    }

    public async remove(): Promise<void> {
        Util.confirm(vscode.l10n.t("Delete the etcd key {0}?", this.keyPath), async () => {
            try {
                const connection = await this.getEtcdConnection();
                const deleted = await connection.remove(this.keyPath);
                this.provider?.reload(this.parent || this);
                vscode.window.showInformationMessage(vscode.l10n.t("Deleted {0} key(s).", String(deleted)));
            } catch (error) {
                Console.reportError(error, vscode.l10n.t("Delete from etcd failed"));
            }
        });
    }

    public copyName(): void {
        Util.copyToBoard(this.keyPath);
    }

}
