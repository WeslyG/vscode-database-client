import { Console } from "@/common/Console";
import { Global } from "@/common/global";
import * as path from "path";
import * as vscode from "vscode";
import { CodeCommand, ConfigKey, Constants, DatabaseType, ModelType } from "../../common/constants";
import { Util } from "../../common/util";
import { DbTreeDataProvider } from "../../provider/treeDataProvider";
import { DatabaseCache } from "../../service/common/databaseCache";
import { ConnectionManager } from "../../service/connectionManager";
import { CopyAble } from "../interface/copyAble";
import { CommandKey, Node } from "../interface/node";
import { TableGroup } from "../main/tableGroup";
import { ViewGroup } from "../main/viewGroup";
import { CatalogNode } from "./catalogNode";
import { SchemaNode } from "./schemaNode";
import { UserGroup } from "./userGroup";
import { GlobalState, WorkState } from "@/common/state";
import axios, { AxiosRequestConfig } from "axios";

/**
 * TODO: 切换为使用连接池, 现在会导致消费队列不正确, 导致视图失去响应
 */
export class ConnectionNode extends Node implements CopyAble {

    public iconPath: string | vscode.ThemeIcon = path.join(Constants.RES_PATH, "icon/mysql.svg");
    public contextValue: string = ModelType.CONNECTION;
    constructor(readonly key: string, readonly parent: Node) {
        super(key)
        this.init(parent)
        this.label = (this.usingSSH) ? `${this.ssh.host}@${this.ssh.port}` : `${this.host}@${this.instanceName ? this.instanceName : this.port}`;
        if (this.dbType == DatabaseType.SQLITE) {
            this.label = this.dbPath;
        } else if (this.dbType == DatabaseType.DUCKDB) {
            this.label = this.dbPath;
        } else if (this.dbType == DatabaseType.SNOWFLAKE) {
            this.label = this.account || this.host;
        }
        this.cacheSelf()
        if (parent.name) {
            this.name = parent.name
            const preferName = Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true)
            preferName ? this.label = parent.name : this.description = parent.name;
        }
        // https://www.iloveimg.com/zh-cn/resize-image/resize-svg
        if (this.dbType == DatabaseType.PG) {
            this.iconPath = path.join(Constants.RES_PATH, "icon/pg_server.svg");
        } else if (this.dbType == DatabaseType.REDSHIFT) {
            this.iconPath = path.join(Constants.RES_PATH, "icon/redshift.svg");
        } else if (this.dbType == DatabaseType.SNOWFLAKE) {
            this.iconPath = path.join(Constants.RES_PATH, "icon/snowflake.svg");
        } else if (this.dbType == DatabaseType.KINGBASE) {
            this.iconPath = new vscode.ThemeIcon("database");
        } else if (this.dbType == DatabaseType.DAMENG) {
            this.iconPath = new vscode.ThemeIcon("database");
        } else if (this.dbType == DatabaseType.MSSQL) {
            this.iconPath = path.join(Constants.RES_PATH, "icon/mssql_server.png");
        } else if (this.dbType == DatabaseType.SQLITE) {
            this.iconPath = path.join(Constants.RES_PATH, "icon/sqlite-icon.svg");
        } else if (this.dbType == DatabaseType.DUCKDB) {
            this.iconPath = path.join(Constants.RES_PATH, "icon/duckdb.svg");
        } else if (this.dbType == DatabaseType.CLICKHOUSE) {
            this.iconPath = path.join(Constants.RES_PATH, "icon/clickhouse.svg");
        } else if (this.dbType == DatabaseType.DORIS) {
            this.iconPath = path.join(Constants.RES_PATH, "icon/doris.svg");
        } else if (this.dbType == DatabaseType.TDENGINE) {
            this.iconPath = path.join(Constants.RES_PATH, "icon/tdengine.svg");
        } else if (this.dbType == DatabaseType.ORACLE) {
            this.iconPath = new vscode.ThemeIcon("database");
        } else if (this.dbType == DatabaseType.MONGO_DB) {
            this.iconPath = path.join(Constants.RES_PATH, "icon/mongodb-icon.svg");
        }
        // Console.log('$$$$$$$$$$$$' + this.name + this.disable)
        if (this.disable || this.disable == undefined) {
            this.collapsibleState = vscode.TreeItemCollapsibleState.None;
            this.description = (this.description || '') + " closed"
            return;
        }
        const lcp = ConnectionManager.activeNode;
        if (lcp && lcp.getConnectId().includes(this.getConnectId())) {
            this.description = (this.description || '') + " Active"
        }
        try {
            this.getChildren()
        } catch (error) {
            Console.log(error)
        }
    }

    // 获取连接节点下层
    public async getChildren(isRresh: boolean = false): Promise<Node[]> {
Console.log('asdasd')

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
            && this.dbType != DatabaseType.DAMENG
            && this.dbType != DatabaseType.CLICKHOUSE
            && this.dbType != DatabaseType.DORIS
            && this.dbType != DatabaseType.TDENGINE
            && this.contextValue == ModelType.CONNECTION;
        // pg/mssql与mysql相比多一层Catalog
        const sql = hasCatalog ? this.dialect.showDatabases() : this.dialect.showSchemas();
        return this.execute<any[]>(sql)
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

                if (Global.getConfig("showUser") && !hasCatalog) {
                    databaseNodes.unshift(new UserGroup(vscode.l10n.t("USER"), this));
                }
                DatabaseCache.setSchemaListOfConnection(this.uid, databaseNodes);

                return databaseNodes;
            })
    }

    public copyName() {
        Util.copyToBoard(this.host)
    }

    // 新建查询
    public async newQuery() {

        const { QueryWorkspacePage } = await import("../../service/result/queryWorkspace");
        await QueryWorkspacePage.open(this);
        let childMap = {};
        const dbNameList = (await this.getChildren()).filter((databaseNode) => (databaseNode instanceof SchemaNode || databaseNode instanceof CatalogNode)).map((databaseNode) => {
            childMap[databaseNode.uid] = databaseNode
            return (this.dbType == DatabaseType.MYSQL || this.dbType == DatabaseType.ORACLE || this.dbType == DatabaseType.DAMENG || this.dbType == DatabaseType.CLICKHOUSE || this.dbType == DatabaseType.DORIS || this.dbType == DatabaseType.TDENGINE)
                ? databaseNode.schema
                : databaseNode.database;
        });
        let dbName: string;
        if (dbNameList.length == 1) {
            dbName = dbNameList[0]
        }
        if (dbNameList.length > 1) {
            dbName = await vscode.window.showQuickPick(dbNameList, { placeHolder: vscode.l10n.t("active database") })
        }
        ConnectionManager.changeActive(dbName ? childMap[`${this.getConnectId()}@${dbName}`] : this)

    }

    // 新建数据库
    public createDatabase() {
        vscode.window.showInputBox({ placeHolder: vscode.l10n.t('Input you want to create new database name.') })
            .then(async (inputContent) => {
                if (!inputContent) { return; }
                this.execute(this.dialect.createDatabase(inputContent)).then(() => {
                    DatabaseCache.clearDatabaseCache(this.uid);
                    DbTreeDataProvider.refresh(this);
                    vscode.window.showInformationMessage(`create database ${inputContent} success!`);
                });
            });
    }

    // 删除连接
    public async deleteConnection(context: vscode.ExtensionContext) {
        Util.confirm(vscode.l10n.t(`Are you sure you want to delete Connection {0} ? `, this.label), async () => {
            this.indent({ command: CommandKey.delete })

        })
    }

    public static init() { }

}
