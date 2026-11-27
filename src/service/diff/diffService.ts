import { DatabaseType } from "@/common/constants"
import { Global } from "@/common/global"
import { Node } from "@/model/interface/node"
import { TableNode } from "@/model/main/tableNode"
import { NodeUtil } from "@/model/nodeUtil"
import { ColumnNode } from "@/model/other/columnNode"
import { DbTreeDataProvider } from "@/provider/treeDataProvider"
import { ViewManager } from "@/common/viewManager"

import { ConnectionManager } from "../connectionManager"
import { QueryUnit } from "../queryUnit"

import { UserGroup } from "@/model/database/userGroup"
import { TableGroup } from "@/model/main/tableGroup"
import { InfoNode } from "@/model/other/infoNode"
import * as vscode from "vscode";

interface SqlDiffItem {
    type: string;
    sql: string;
}

/** Payload of the "start" message: the two connections to compare. */
interface StartMessage {
    from: { db: { uid: string } };
    to: { db: { uid: string } };
}

/** Payload of the "sync" message: the chosen database and the SQL to run. */
interface SyncMessage {
    option: { from: { connection: string; database: string; schema: string } };
    sqlList: SqlDiffItem[];
}

export class DiffService {
    startDiff(provider: DbTreeDataProvider) {

        ViewManager.createWebviewPanel({
            path: "app", title: "Struct Sync",
            splitView: false, iconPath: Global.getExtPath("resources", "icon", "diagram.svg"),
            eventHandler: (handler => {
                handler.on("init", () => {
                    handler.emit('route', 'structDiff')
                }).on("route-structDiff", async () => {
                    const nodes = (await provider.getConnectionNodes())
                    const databaseList: Record<string, Node[]> = {}
                    for (const node of nodes) {
                        try {
                            databaseList[node.uid] = (await node.getChildren()).filter(dbNode => !(dbNode instanceof UserGroup))
                        } catch (error) {
                            databaseList[node.uid] = [new InfoNode(vscode.l10n.t("Load fail."))]
                        }
                    }
                    const data = { nodes: NodeUtil.removeParent(nodes), databaseList: NodeUtil.removeParent(databaseList) };
                    handler.emit('structDiffData', data)
                }).on<StartMessage>("start", async (opt) => {
                    const fromTables = await new TableGroup(Node.nodeCache[opt.from.db.uid]).getChildren()
                    const toTables = await new TableGroup(Node.nodeCache[opt.to.db.uid]).getChildren()
                    const sqlList = await this.compareTables(fromTables, toTables);
                    handler.emit("compareResult", { sqlList })
                }).on<SyncMessage>("sync", async ({ option, sqlList }) => {

                    const databaseId = `${option.from.connection}@${option.from.database}@${option.from.schema}`
                    const dbNode = Node.nodeCache[databaseId]
                    try {
                        await QueryUnit.runBatch(await ConnectionManager.getConnection(dbNode), sqlList.map((sql: SqlDiffItem) => sql.sql))
                        handler.emit("syncSuccess")
                    } catch (error) {
                        handler.emit("error", error instanceof Error ? error.message : error)
                    }
                })
            })
        })

    }

    private async compareTables(fromTables: Node[], toTables: Node[]): Promise<SqlDiffItem[]> {
        const toTablesMap: Record<string, Node> = {}
        const sqlList: SqlDiffItem[] = [];
        for (const table of toTables) {
            toTablesMap[table.label] = table;
        }

        for (const table of fromTables) {
            if (toTablesMap[table.label]) {
                const fromChilds = await table.getChildren()
                const toChilds = await (toTablesMap[table.label] as TableNode).getChildren()
                sqlList.push(...await this.comapreChilds(fromChilds, toChilds))
                delete toTablesMap[table.label];
            } else {
                sqlList.push({ type: 'remove', sql: `Drop table ${table.label}` });
            }
        }

        for (const newTable in toTablesMap) {
            const newTableNode = toTablesMap[newTable] as TableNode;
            sqlList.push({ type: 'add', sql: (await newTableNode.showSource(false)) ?? "" });
        }
        return sqlList;
    }

    private async comapreChilds(fromColumns: Node[], toTables: Node[]): Promise<SqlDiffItem[]> {
        const toColumnsMap: Record<string, Node> = {}
        const sqlList: SqlDiffItem[] = [];
        for (const table of toTables) {
            toColumnsMap[table.label] = table;
        }

        fromColumns.forEach((node) => {
            const fromColumn = node as ColumnNode;
            if (toColumnsMap[fromColumn.label]) {
                const toColumnNode = toColumnsMap[fromColumn.label] as ColumnNode
                if (toColumnNode.type != fromColumn.type) {
                    if (toColumnNode.dbType == DatabaseType.MSSQL || toColumnNode.dbType == DatabaseType.PG) {
                        sqlList.push({ type: 'change', sql: `ALTER TABLE ${toColumnNode.table} ALTER COLUMN ${toColumnNode.label} ${toColumnNode.type}` });
                    } else {
                        sqlList.push({ type: 'change', sql: `ALTER TABLE ${toColumnNode.table} CHANGE ${toColumnNode.label} ${toColumnNode.label} ${toColumnNode.type} ;` });
                    }
                }
                delete toColumnsMap[fromColumn.label];
            } else {
                sqlList.push({ type: 'remove', sql: `ALTER TABLE ${fromColumn.wrap(fromColumn.table)} DROP COLUMN ${fromColumn.wrap(fromColumn.label)};` });
            }
        })

        for (const toColumn in toColumnsMap) {
            const newColumnNode = toColumnsMap[toColumn] as ColumnNode;
            if (newColumnNode.dbType == DatabaseType.MSSQL) {
                sqlList.push({ type: 'add', sql: `ALTER TABLE ${newColumnNode.table} ADD ${newColumnNode.label} ${newColumnNode.column.type};` });
            } else {
                sqlList.push({ type: 'add', sql: `ALTER TABLE ${newColumnNode.table} ADD COLUMN ${newColumnNode.label} ${newColumnNode.column.type};` });

            }
        }
        return sqlList;
    }

}