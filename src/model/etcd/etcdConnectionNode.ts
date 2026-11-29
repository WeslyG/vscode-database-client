import { ConfigKey, Constants, ModelType } from "@/common/constants";
import { Global } from "@/common/global";
import { Util } from "@/common/util";
import { CommandKey, Node } from "@/model/interface/node";
import * as path from "path";
import * as vscode from "vscode";
import { EtcdBaseNode } from "./etcdBaseNode";
import { EtcdKeyNode } from "./etcdKeyNode";

export class EtcdConnectionNode extends EtcdBaseNode {
    public contextValue: string = ModelType.ETCD_CONNECTION;
    public iconPath: string | vscode.ThemeIcon = path.join(Constants.RES_PATH, "icon/etcd.svg");

    constructor(readonly key: string, readonly parent: Node) {
        super(key);
        this.init(parent);
        this.label = this.connectionUrl || this.host || "etcd";
        if (parent.name) {
            this.name = parent.name;
            const preferName = Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true);
            if (preferName) {
                this.label = parent.name;
            } else {
                this.description = parent.name;
            }
        }
        this.cacheSelf();
        if (this.disable || this.disable == undefined) {
            this.collapsibleState = vscode.TreeItemCollapsibleState.None;
            this.description = (this.description || "") + " closed";
            return;
        }
        this.applyAvailability();
    }

    async getChildren(): Promise<Node[]> {
        try {
            const connection = await this.getEtcdConnection();
            const version = await connection.version();
            return [new EtcdKeyNode("/", false, this, version.server ? `etcd ${version.server}` : undefined)];
        } catch (error) {
            return this.infoOnError("Open etcd", error);
        }
    }

    public copyName() {
        Util.copyToBoard(String(this.connectionUrl || this.host || this.label));
    }

    public async deleteConnection() {
        Util.confirm(vscode.l10n.t(`Are you sure you want to Delete Connection {0} ? `, this.label), async () => {
            this.indent({ command: CommandKey.delete });
        });
    }
}
