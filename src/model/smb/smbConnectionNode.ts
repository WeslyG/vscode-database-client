import { ConfigKey, Constants, ModelType } from "@/common/constants";
import { Global } from "@/common/global";
import { Util } from "@/common/util";
import { sharePathOf } from "@/service/connect/smbConnection";
import { Node } from "../interface/node";
import * as path from "path";
import * as vscode from "vscode";
import { SmbBaseNode, messageOf } from "./smbBaseNode";
import { InfoNode } from "../other/infoNode";
import { SmbFolderNode } from "./smbFolderNode";

/**
 * The connection node is the root of the share, so it carries the folder actions as well as
 * the connection ones: a person who opens a share wants to upload into it right away.
 */
export class SmbConnectionNode extends SmbBaseNode {
    public contextValue: string = ModelType.SMB_CONNECTION;
    public iconPath: string | vscode.ThemeIcon = path.join(Constants.RES_PATH, "icon/smb.svg");
    public fullPath: string = "";

    constructor(readonly key: string, readonly parent: Node) {
        super(key);
        this.init(parent);
        this.label = this.usingSSH ? `${this.ssh!.host}@${this.ssh!.port}` : `${this.host}@${this.port}`;
        this.description = this.database || "";
        if (parent.name) {
            this.name = parent.name;
            const preferName = Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true);
            if (preferName) {
                this.label = parent.name;
                this.description = this.database || "";
            } else {
                this.description = `${parent.name} ${this.database || ""}`.trim();
            }
        }
        this.cacheSelf();
        if (this.disable || this.disable == undefined) {
            this.collapsibleState = vscode.TreeItemCollapsibleState.None;
            this.description = `${this.description || ""} closed`.trim();
            return;
        }
        this.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        this.tooltip = `${sharePathOf(this)}${this.domain ? `\n${this.domain}` : ""}`;
        this.applyAvailability();
    }

    async getChildren(): Promise<Node[]> {
        try {
            const entries = await this.readEntries("", this.showHidden === true);
            return SmbFolderNode.build(entries, this, "");
        } catch (error) {
            return [new InfoNode(messageOf(error))];
        }
    }

    public copyIP(): void {
        Util.copyToBoard(`${this.host}@${this.port}`);
    }

    public copyName(): void {
        Util.copyToBoard(sharePathOf(this));
    }
}
