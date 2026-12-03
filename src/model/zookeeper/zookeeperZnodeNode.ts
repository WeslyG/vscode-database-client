import { ModelType } from "@/common/constants";
import { FileManager, FileModel } from "@/common/filesManager";
import { Console } from "@/common/Console";
import { Util } from "@/common/util";
import { Node } from "@/model/interface/node";
import { joinZooKeeperPath } from "@/service/connect/zookeeperConnection";
import * as vscode from "vscode";
import { ZooKeeperBaseNode } from "./zookeeperBaseNode";
import { exceedsPreviewLimit, labelFromPath, previewFileName } from "@/model/valuePreview";

export class ZooKeeperZnodeNode extends ZooKeeperBaseNode {
    public contextValue: string = ModelType.ZOOKEEPER_ZNODE;
    public iconPath: string | vscode.ThemeIcon = new vscode.ThemeIcon("symbol-field");

    constructor(public znodePath: string, readonly parent: Node) {
        super(labelFromPath(znodePath));
        this.init(parent);
        this.label = labelFromPath(znodePath);
        this.tooltip = znodePath;
        this.command = {
            command: "dbclient.zookeeper.znode.open",
            arguments: [this],
            title: vscode.l10n.t("Open Znode Data"),
        };
    }

    async getChildren(): Promise<Node[]> {
        try {
            const connection = await this.getZooKeeperConnection();
            const children = await connection.listChildren(this.znodePath);
            return children
                .sort((a, b) => a.localeCompare(b))
                .map((child) => new ZooKeeperZnodeNode(joinZooKeeperPath(this.znodePath, child), this));
        } catch (error) {
            return this.infoOnError("List ZooKeeper children", error);
        }
    }

    public async open() {
        try {
            const connection = await this.getZooKeeperConnection();
            const content = await connection.getData(this.znodePath);
            if (exceedsPreviewLimit(content.length)) {
                vscode.window.showErrorMessage(vscode.l10n.t("This znode is larger than 1 MB and cannot be opened."));
                return;
            }
            const text = content.toString("utf8");
            const fileName = previewFileName(labelFromPath(this.znodePath) || "root", text);
            const tempPath = await FileManager.record(`temp/zookeeper/${fileName}`, text, FileModel.WRITE);
            vscode.commands.executeCommand("vscode.open", vscode.Uri.file(tempPath));
        } catch (error) {
            Console.reportError(error, vscode.l10n.t("Open znode failed"));
        }
    }

    public copyName(): void {
        Util.copyToBoard(this.znodePath);
    }

}
