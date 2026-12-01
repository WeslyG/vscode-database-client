import { Global } from "@/common/global"
import * as path from "path";
import * as vscode from "vscode";
import { ConfigKey, Constants, DatabaseType, ModelType } from "../../common/constants"
import { Util } from "../../common/util"
import { DbTreeDataProvider } from "../../provider/treeDataProvider"
import { DatabaseCache } from "../../service/common/databaseCache"
import { ConnectionManager } from "../../service/connectionManager"
import { CopyAble } from "../interface/copyAble"
import { CommandKey, Node } from "../interface/node"
import { TableGroup } from "../main/tableGroup"
import { ViewGroup } from "../main/viewGroup"
import { CatalogNode } from "./catalogNode"
import { SchemaNode } from "./schemaNode"
import { UserGroup } from "./userGroup"
import { descriptorOf } from "@/service/databaseTypes";

/**
 */
export class ConnectionNode extends Node implements CopyAble {

    public iconPath: string | vscode.ThemeIcon = path.join(Constants.RES_PATH, "icon/mysql.svg");
    public contextValue: string = ModelType.CONNECTION;

    constructor(readonly key: string, readonly parent: Node) {
        super(key)
        this.init(parent)
        this.label = (this.usingSSH) ? `${this.ssh!.host}@${this.ssh!.port}` : `${this.host}@${this.instanceName ? this.instanceName : this.port}`;
        if (this.dbType == DatabaseType.SQLITE) {
            this.label = this.dbPath!;
        } else if (this.dbType == DatabaseType.DUCKDB) {
            this.label = this.dbPath!;
        }
        this.cacheSelf()
        if (parent.name) {
            this.name = parent.name
            const preferName = Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true)
            if (preferName) {
                this.label = parent.name;
            } else {
                this.description = parent.name;
            }
        }
        // https://www.iloveimg.com/zh-cn/resize-image/resize-svg
        const descriptor = descriptorOf(this.dbType);
        if (descriptor.icon) {
            this.iconPath = path.join(Constants.RES_PATH, descriptor.icon);
        } else if (descriptor.themeIcon) {
            this.iconPath = new vscode.ThemeIcon(descriptor.themeIcon);
        }
        if (this.disable || this.disable == undefined) {
            this.collapsibleState = vscode.TreeItemCollapsibleState.None;
            this.description = (this.description || '') + " closed"
            return;
        }
        this.applyAvailability();
        const lcp = ConnectionManager.activeNode;
        if (lcp && lcp.getConnectId().includes(this.getConnectId())) {
            this.description = (this.description || '') + " Active"
        }
        // No preload here. This used to call getChildren() and forget about it, which opened a
        // connection for every row the list drew - including the unreachable ones, whose
        // failures triggered a redraw that built the rows again, opening them again. Fifty dead
        // connections turned into hundreds of attempts a second. A row is drawn from what is
        // saved; the socket opens when somebody expands or opens it.
    }

    public async getChildren(isRresh: boolean = false): Promise<Node[]> {

        if (this.dbType == DatabaseType.SQLITE || this.dbType == DatabaseType.DUCKDB) {
            return [new TableGroup(this), new ViewGroup(this)];
        }

        let dbNodes = DatabaseCache.getSchemaListOfConnection(this.uid);
        if (dbNodes && !isRresh) {
            // update active state.
            return dbNodes.map(dbNode => {
                if (dbNode.contextValue == ModelType.USER_GROUP) {
                    return new UserGroup(dbNode.label, this)
                } else if (dbNode.contextValue == ModelType.CATALOG) {
                    return new CatalogNode(dbNode.label, this)
                }
                return new SchemaNode(dbNode.label, this)
            });
        }

        const hasCatalog = this.dbType != DatabaseType.MYSQL
            && this.dbType != DatabaseType.ORACLE
            && this.dbType != DatabaseType.CLICKHOUSE
            && this.dbType != DatabaseType.TDENGINE
            && this.dbType != DatabaseType.CASSANDRA
            && this.contextValue == ModelType.CONNECTION;
        const sql = hasCatalog ? this.dialect!.showDatabases() : this.dialect!.showSchemas();
        return this.execute<Record<string, string>[]>(sql)
            .then((databases) => {
                const includeDatabaseArray = this.includeDatabases?.toLowerCase()?.split(",")
                const usingInclude = this.includeDatabases && includeDatabaseArray && includeDatabaseArray.length >= 1;
                const databaseNodes = databases.filter((db) => {
                    if (usingInclude && !db.schema) {
                        return includeDatabaseArray.indexOf(db.Database.toLocaleLowerCase()) != -1;
                    }
                    return true;
                }).map<SchemaNode | CatalogNode>((database) => {
                    return hasCatalog ?
                        new CatalogNode(database.Database, this)
                        : new SchemaNode(database.schema || database.Database, this);
                });

                if (Global.getConfig("showUser") && !hasCatalog && this.dbType != DatabaseType.CASSANDRA) {
                    databaseNodes.unshift(new UserGroup(vscode.l10n.t("USER"), this));
                }
                DatabaseCache.setSchemaListOfConnection(this.uid, databaseNodes);

                return databaseNodes;
            })
    }

    public copyName() {
        Util.copyToBoard(this.host)
    }

    public async newQuery() {

        const { QueryWorkspacePage } = await import("../../service/result/queryWorkspace");
        await QueryWorkspacePage.open(this);
        const childMap: Record<string, Node> = {};
        const dbNameList = (await this.getChildren()).filter((databaseNode) => (databaseNode instanceof SchemaNode || databaseNode instanceof CatalogNode)).map((databaseNode) => {
            childMap[databaseNode.uid] = databaseNode
            return (this.dbType == DatabaseType.MYSQL || this.dbType == DatabaseType.ORACLE || this.dbType == DatabaseType.CLICKHOUSE || this.dbType == DatabaseType.TDENGINE || this.dbType == DatabaseType.CASSANDRA)
                ? databaseNode.schema
                : databaseNode.database!;
        });
        let dbName: string | undefined;
        if (dbNameList.length == 1) {
            dbName = dbNameList[0]
        }
        if (dbNameList.length > 1) {
            dbName = await vscode.window.showQuickPick(dbNameList, { placeHolder: vscode.l10n.t("active database") })
        }
        ConnectionManager.changeActive(dbName ? childMap[`${this.getConnectId()}@${dbName}`] : this)

    }

    public createDatabase() {
        vscode.window.showInputBox({ placeHolder: vscode.l10n.t('Input you want to create new database name.') })
            .then(async (inputContent) => {
                if (!inputContent) { return; }
                this.execute(this.dialect!.createDatabase(inputContent)).then(() => {
                    DatabaseCache.clearDatabaseCache(this.uid);
                    DbTreeDataProvider.refresh(this);
                    vscode.window.showInformationMessage(`create database ${inputContent} success!`);
                });
            });
    }

    public async deleteConnection(context: vscode.ExtensionContext) {
        Util.confirm(vscode.l10n.t(`Are you sure you want to delete Connection {0} ? `, this.label), async () => {
            this.indent({ command: CommandKey.delete })

        })
    }

    public static init() { }

}
