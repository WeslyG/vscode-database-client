import { Global } from "@/common/global";
import * as vscode from "vscode";
import { DatabaseType, ModelType } from "../../common/constants";
import { Util } from '../../common/util';
import { DbTreeDataProvider } from '../../provider/treeDataProvider';
import { DatabaseCache } from "../../service/common/databaseCache";
import { ConnectionManager } from "../../service/connectionManager";
import { QueryUnit } from "../../service/queryUnit";
import { CopyAble } from "../interface/copyAble";
import { Node } from "../interface/node";
import { FunctionGroup } from "../main/functionGroup";
import { ProcedureGroup } from "../main/procedureGroup";
import { TableGroup } from "../main/tableGroup";
import { TriggerGroup } from "../main/triggerGroup";
import { ViewGroup } from "../main/viewGroup";
import { MongoTableGroup } from "../mongo/mongoTableGroup";
import { QueryGroup } from "../query/queryGroup";

export class SchemaNode extends Node implements CopyAble {


    public contextValue: string = ModelType.SCHEMA;
    constructor(public schema: string, readonly parent: Node) {
        super(schema)
        this.init(this.parent)
        this.cacheSelf()
        this.iconPath = this.getIcon()
        const lcp = ConnectionManager.activeNode;
        if (this.isActive(lcp) && (lcp.database == this.database) && (lcp.schema == this.schema)) {
            this.iconPath=this.getIcon(true)
            this.description = `Active`
        }
    }

    private getIcon(active?: boolean): vscode.ThemeIcon {

        const iconId = this.dbType == DatabaseType.MYSQL || this.dbType == DatabaseType.DORIS || this.dbType == DatabaseType.TDENGINE || this.dbType == DatabaseType.CASSANDRA ? "database" : "symbol-struct"
        if(Util.supportColorIcon()){
            return new vscode.ThemeIcon(iconId, new vscode.ThemeColor(active?'charts.blue':'dropdown.foreground'));
        }
        return new vscode.ThemeIcon(iconId);
    }

    public getChildren(): Promise<Node[]> | Node[] {

        if(this.dbType==DatabaseType.MONGO_DB){
            return [ new MongoTableGroup(this) ]
        }

        if (this.dbType == DatabaseType.CASSANDRA) {
            // A keyspace holds tables and materialized views only: there are no
            // procedures, triggers, functions or SQL queries to list.
            const cassandraChilds: Node[] = [new TableGroup(this)];
            if (Global.getConfig('showView')) {
                cassandraChilds.push(new ViewGroup(this))
            }
            return cassandraChilds;
        }

        let childs: Node[] = [new TableGroup(this)];

        if (Global.getConfig('showView')) {
            childs.push(new ViewGroup(this))
        }

        if (Global.getConfig('showQuery')) {
            childs.push(new QueryGroup(this))
        }
        if (Global.getConfig('showProcedure')) {
            childs.push(new ProcedureGroup(this))
        }
        if (Global.getConfig('showFunction')) {
            childs.push(new FunctionGroup(this))
        }
        if (Global.getConfig('showTrigger')) {
            childs.push(new TriggerGroup(this))
        }

        return childs;
    }

    public dropDatatabase() {

        const target = this.dbType == DatabaseType.ORACLE || this.dbType == DatabaseType.DAMENG
            ? 'user'
            : (this.dbType == DatabaseType.CASSANDRA
                ? 'keyspace'
                : (this.dbType == DatabaseType.MSSQL || this.dbType == DatabaseType.PG || this.dbType == DatabaseType.REDSHIFT || this.dbType == DatabaseType.SNOWFLAKE || this.dbType == DatabaseType.KINGBASE ? 'schema' : 'database'));
        vscode.window.showInputBox({
            prompt: vscode.l10n.t(`Are you sure you want to drop {0} {1} ?`, target, this.schema),
            placeHolder: vscode.l10n.t(`Input {0} name to confirm.`, target)
        }).then(async (inputContent) => {
            if (inputContent && inputContent.toLowerCase() == this.schema.toLowerCase()) {
                this.execute(`DROP ${target} ${this.wrap(this.schema)}`).then(async () => {
                    for (const child of await this.getChildren()) {
                        DatabaseCache.setChildCache(child.uid, null)
                    }
                    DatabaseCache.clearDatabaseCache(`${this.getConnectId()}`)
                    DbTreeDataProvider.refresh(this.parent);
                    vscode.window.showInformationMessage(`Drop ${target} ${this.schema} success!`)
                })
            } else {
                vscode.window.showInformationMessage(`Cancel drop ${target} ${this.schema}`)
            }
        })

    }


    public async truncateDb() {


        vscode.window.showInputBox({
                prompt: vscode.l10n.t(`Dangerous: Are you sure you want to truncate database {0} ?`, this.schema),
                placeHolder: vscode.l10n.t('Input database name to confirm.')
            }).then(async (inputContent) => {
            if (inputContent && inputContent.toLowerCase() == this.schema.toLowerCase()) {
                const connection = await ConnectionManager.getConnection(this);
                QueryUnit.queryPromise(connection, this.dialect!.truncateDatabase(this.schema)).then(async (res) => {
                    // queryPromise resolves a QueryResult, this path has always treated it as rows
                    const rows = res as unknown as Record<string, string>[];
                    await QueryUnit.runBatch(connection, rows.map(data => data.trun))
                    vscode.window.showInformationMessage(vscode.l10n.t(`Truncate database {0} success!`, this.schema))
                })
            } else {
                vscode.window.showInformationMessage(vscode.l10n.t(`Cancel truncate database {0}!`, this.schema))
            }
        })

    }

    public async newQuery() {

        const { QueryWorkspacePage } = await import("../../service/result/queryWorkspace");
        await QueryWorkspacePage.open(this);

    }

    public copyName() {
        Util.copyToBoard(this.schema)
    }

}
