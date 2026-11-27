import { Util } from "@/common/util";
import { ThemeColor, ThemeIcon } from "vscode";
import { DatabaseType, ModelType } from "../../common/constants";
import { QueryUnit } from "../../service/queryUnit";
import { Node } from "../interface/node";
import { InfoNode } from "../other/infoNode";
import { TableNode } from "./tableNode";
import { TableMeta } from "@/common/typeDef";
import { NodeUtil } from "../nodeUtil";
import * as vscode from 'vscode';
import { Console } from "@/common/Console";
import { GlobalState } from "@/common/state";
import { FilterNode } from "../other/FilterNode";
import { Global } from "@/common/global";

export class TableGroup extends Node {

    public iconPath=new ThemeIcon("list-flat")
    public contextValue: string = ModelType.TABLE_GROUP;
    public pinedTables: string[] = [];
    public stateKey:string = '';
    constructor(readonly parent: Node) {
        super(vscode.l10n.t("Table"));
        this.init(parent);

        if (parent.dbType == DatabaseType.MYSQL || parent.dbType == DatabaseType.ORACLE || parent.dbType == DatabaseType.DAMENG || parent.dbType == DatabaseType.CLICKHOUSE || parent.dbType == DatabaseType.DORIS || parent.dbType == DatabaseType.TDENGINE || parent.dbType == DatabaseType.CASSANDRA) {
            this.stateKey = this.key + '-default-' + this.parent.label + '-TableFilterKeyword'
            const pinedTablesMap = parent.pinedTablesMap as Record<string, string[]> | undefined;
            if (pinedTablesMap != null && pinedTablesMap['default-' + this.parent.label] != null) {
                // schemeNode
                this.pinedTables = pinedTablesMap['default-' + this.parent.label];
            }
        } else if(parent.dbType == DatabaseType.MSSQL || parent.dbType == DatabaseType.PG || parent.dbType == DatabaseType.REDSHIFT || parent.dbType == DatabaseType.SNOWFLAKE || parent.dbType == DatabaseType.KINGBASE) {
            // this.parent.parent is catalog
            // this.parent is schema
            this.stateKey = this.key + '-' + this.parent.parent!.label + '-' + this.parent.label + '-TableFilterKeyword'

            const pinedTablesMap = parent.pinedTablesMap as Record<string, string[]> | undefined;
            if (pinedTablesMap != null && pinedTablesMap[this.parent.parent!.label + '-' + this.parent.label] != null) {
                this.pinedTables = pinedTablesMap[this.parent.parent!.label + '-' + this.parent.label];
            }
        }

        
        if(Util.supportColorIcon()){
            this.iconPath = new ThemeIcon("list-flat", new ThemeColor("terminal.ansiBlue"));
        }
    }

    public async updatePinedTables() {
        {
            const connectionKey = this.connectionKey;
            const key = this.key
            const connections = GlobalState.get<{ [key: string]: Node }>(connectionKey, {});
            if (this.dbType == DatabaseType.MYSQL || this.dbType == DatabaseType.ORACLE || this.dbType == DatabaseType.DAMENG || this.dbType == DatabaseType.CLICKHOUSE || this.dbType == DatabaseType.DORIS || this.dbType == DatabaseType.TDENGINE || this.dbType == DatabaseType.CASSANDRA) {
                Console.log(this.pinedTables)
                if (this.pinedTables != null) {
                    // schemeNode
                    const connectionNode = this.parent.parent!;
                    const pinedTablesMap = (connectionNode.pinedTablesMap ??= {}) as Record<string, string[]>;
                    pinedTablesMap['default-' + this.parent.label] = this.pinedTables;
                }
                connections[key] = await Node.serializeConnection(this.parent.parent!) as unknown as Node;
            } else if(this.parent.dbType == DatabaseType.MSSQL || this.parent.dbType == DatabaseType.PG || this.parent.dbType == DatabaseType.REDSHIFT || this.parent.dbType == DatabaseType.SNOWFLAKE || this.parent.dbType == DatabaseType.KINGBASE) {
                if (this.pinedTables != null) {
                    // schemeNode
                    const connectionNode = this.parent.parent!.parent!;
                    const pinedTablesMap = (connectionNode.pinedTablesMap ??= {}) as Record<string, string[]>;
                    pinedTablesMap[this.parent.parent!.label + '-' + this.parent.label] = this.pinedTables;
                }
                connections[key] = await Node.serializeConnection(this.parent.parent!.parent!) as unknown as Node;
            } else {
                return;
            }
            await GlobalState.update(connectionKey, connections);
        }
    }

    public async pinTable(table: string) {
        if (!this.pinedTables.includes(table)) {
            this.pinedTables.push(table);
        }
        this.updatePinedTables();
        this.reload();
    }

    public async unpinTable(table: string) {
        this.pinedTables = this.pinedTables.filter(ele => ele !== table);
        this.updatePinedTables();
        this.reload();
    }

    public async reload() {
        await this.getChildren(false);
        this.provider?.reload(this);
    }

    private parseTableFilterKeywords(keyword: string): string[] {
        if (!keyword) {
            return [];
        }
        return keyword.split(/[,\s]+/).map(item => item.trim()).filter(item => item);
    }

    public filterTable() {
        let tableFilterKeyword = GlobalState.get<string>(this.stateKey) || '';
        vscode.window.showInputBox({
            prompt: vscode.l10n.t(`Enter keyword to filter tables`),
            value: tableFilterKeyword,
            placeHolder: vscode.l10n.t('table name keyword') }).then(async (inputContent) => {
            if (inputContent) {
                GlobalState.update(this.stateKey, inputContent.trim());
                vscode.window.showInformationMessage(vscode.l10n.t(`filter success!`))
            } else {
                GlobalState.update(this.stateKey, '');
                vscode.window.showErrorMessage(`Cancel`)
            }
            NodeUtil.clearChildCache(this);
            this.reload();
        })
    }

    public async getChildren(isRresh: boolean = false): Promise<Node[]> {
        let tableFilterLabel = '';
        let tableFilterKeyword = GlobalState.get<string>(this.stateKey) || '';
        if (!tableFilterKeyword) {
            tableFilterLabel = vscode.l10n.t("Filter: click to filter");
        } else {
            tableFilterLabel = vscode.l10n.t('Filtered') + ': ' + tableFilterKeyword;
        }
        
        let tableNodes: Node[] = this.getChildCache();
        if (tableNodes && !isRresh) {
            const tableNodesPined: TableNode[] = [];
            const tableNodesFilter: TableNode[] = [];
            const tableNodesNew: TableNode[] = [];
            tableNodes.forEach((node) => {
                const table = node as TableNode;
                if (!this.pinedTables.includes(table.table)) {
                    table.pined = false;
                    let tableFilterKeywordList = this.parseTableFilterKeywords(tableFilterKeyword);
                    if (tableFilterKeywordList.length > 0) {
                        let hit = false;
                        tableFilterKeywordList.forEach((eleKeyword) => {
                            if (table.table.indexOf(eleKeyword) > -1) {
                                table.iconPath = new vscode.ThemeIcon("search");
                                tableNodesFilter.push(table);
                                hit = true;
                            }
                        })
                        if (!hit && Global.getConfig('showLeftTables')) {
                            table.iconPath = new vscode.ThemeIcon("split-horizontal");
                            tableNodesNew.push(table);
                        }
                    } else {
                        table.iconPath = new vscode.ThemeIcon("split-horizontal");
                        tableNodesNew.push(table);
                    }
                } else {
                    table.pined = true;
                    table.iconPath = new vscode.ThemeIcon("pinned");
                    tableNodesPined.push(table);
                }
            });
            return [new FilterNode(tableFilterLabel, this), ...tableNodesPined, ...tableNodesFilter, ...tableNodesNew];
        }
        tableNodes = [];
        return this.execute<(TableMeta & { iconPath?: ThemeIcon })[]>(this.dialect!.showTables(this.schema))
            .then((tables) => {
                const tableNodesPined: TableNode[] = [];
                const tableNodesFilter: TableNode[] = [];
                const tableNodesNew: TableMeta[] = [];
                tables.forEach(table => {
                    if (!this.pinedTables.includes(table.name)) {
                        let tableFilterKeywordList = this.parseTableFilterKeywords(tableFilterKeyword);
                        if (tableFilterKeywordList.length > 0) {
                            let hit = false;
                            tableFilterKeywordList.forEach((eleKeyword) => {
                                if (table.name.indexOf(eleKeyword) > -1) {
                                    table.iconPath = new vscode.ThemeIcon("search");
                                    tableNodesFilter.push(new TableNode({...table, pined: false}, this));
                                    hit = true;
                                }
                            })
                            if (!hit && Global.getConfig('showLeftTables')) {
                                table.iconPath = new vscode.ThemeIcon("split-horizontal");
                                tableNodesNew.push(table);
                            }
                        } else {
                            table.iconPath = new vscode.ThemeIcon("split-horizontal");
                            tableNodes.push(new TableNode({...table, pined: false}, this));
                        }
                    } else {
                        tableNodesPined.push(new TableNode({...table, pined: true}, this))
                    }
                })
                if (tableNodesPined.length > 0 || tableNodesFilter.length > 0) {
                    tableNodes = [...tableNodesPined, ...tableNodesFilter, ...tableNodes];
                }
                if (tableNodes == null || tableNodes.length == 0) {
                    tableNodes = [new InfoNode(vscode.l10n.t("This schema has no table"))];
                }
                this.setChildCache(tableNodes);
                return [new FilterNode(tableFilterLabel, this), ...tableNodes];
            })
            .catch((err) => {
                Console.log(err)
                return [new InfoNode(err)];
            });
    }

    public async createTemplate() {

        QueryUnit.showSQLTextDocument(this, this.dialect!.tableTemplate(), 'create-table-template.sql')

    }
}
