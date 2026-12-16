import { Global } from "@/common/global";
import { Util } from "@/common/util";
import { QueryGroup } from "@/model/query/queryGroup";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { QueryUnit } from "@/service/queryUnit";
import { compareVersions } from 'compare-versions';
import * as path from "path";
import { ExtensionContext, ThemeIcon, TreeItemCollapsibleState } from "vscode";
import { ConfigKey, Constants, ModelType } from "../../../common/constants";
import { ConnectionManager } from "../../../service/connectionManager";
import { Node } from "../../interface/node";
import { EsIndexGroup } from "./esIndexGroupNode";
import { EsTemplate } from "./esTemplate";
import * as vscode from "vscode";
import { Console } from "@/common/Console";
const extPackage=require("@/../package.json")

/**
 * https://www.elastic.co/guide/en/elasticsearch/reference/current/index.html
 */
export class EsConnectionNode extends Node {

    private static versionMap: Record<string, string> = {}
    public iconPath: string|ThemeIcon = path.join(Constants.RES_PATH, "icon/elasticsearch.svg");
    public contextValue: string = ModelType.ES_CONNECTION;
    constructor(readonly key: string, readonly parent: Node) {
        super(key)
        this.init(parent)
        if(compareVersions(extPackage.version,'3.6.6')===1){
            this.label = (this.usingSSH) ? `${this.ssh!.host}@${this.ssh!.port}` : `${this.host}`;
        }else{
            this.label = (this.usingSSH) ? `${this.ssh!.host}@${this.ssh!.port}` : `${this.host}@${this.port}`;
        }

        if (parent.name) {
            this.name = parent.name
            const preferName = Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true)
            if (preferName) {
                this.label = parent.name;
            } else {
                this.description = parent.name;
            }
        }
        
        this.cacheSelf()

        if (this.disable) {
            this.collapsibleState = TreeItemCollapsibleState.None;
            this.description=(this.description||'')+" closed"
            return;
        }
    }

    /** Start only after the tree provider has restored authentication. */
    public loadVersion(): void {
        if (this.disable) return;
        if (EsConnectionNode.versionMap[this.label]) {
            this.description = EsConnectionNode.versionMap[this.label];
            if (this.isActive(ConnectionManager.activeNode)) this.description += "   Active";
        } else {
            this.execute<{ version: { number: string } }>('get /').then(res => {
                this.description=`version: ${res.version.number}`
                EsConnectionNode.versionMap[this.label]=this.description
                DbTreeDataProvider.refresh(this)
            }).catch(() => {
                Console.debug("Elasticsearch version unavailable");
            });
        }
    }

    newQuery() {
        QueryUnit.showSQLTextDocument(this,EsTemplate.query,`${this.host}.es`)
    }

    async getChildren(): Promise<Node[]> {

        return [new EsIndexGroup(this),new QueryGroup(this)]

    }

    public copyName() {
        Util.copyToBoard(this.host)
    }

    public async deleteConnection(context: ExtensionContext) {

        Util.confirm(vscode.l10n.t(`Are you sure you want to Delete Connection {0} ? `, this.label), async () => {
            this.deleteProfile()
        })

    }

}