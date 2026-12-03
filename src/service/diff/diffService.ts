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
import { DiffColumn, DiffTable, SqlDiffItem, diffTables } from "./schemaDiff"
import * as vscode from "vscode";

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

    /**
     * The statements that make the source side look like the target side.
     *
     * The walking is here because it is queries; the decisions are in ./schemaDiff, where they can
     * be read and tested without two databases.
     */
    private async compareTables(fromTables: Node[], toTables: Node[]): Promise<SqlDiffItem[]> {
        const fromLabels = new Set(fromTables.map((table) => table.label));
        const toShapes: DiffTable[] = [];
        for (const table of toTables) {
            const shape: DiffTable = { label: table.label, columns: await this.columnsOf(table) };
            if (!fromLabels.has(table.label)) {
                // only a table the source side does not have needs its CREATE statement, and
                // asking for it is a query of its own: do not run it for every table
                shape.source = (await (table as TableNode).showSource(false)) ?? "";
            }
            toShapes.push(shape);
        }

        const fromShapes: DiffTable[] = [];
        for (const table of fromTables) {
            fromShapes.push({ label: table.label, columns: await this.columnsOf(table) });
        }

        const sample = toTables[0] || fromTables[0];
        return diffTables(fromShapes, toShapes, {
            dbType: sample?.dbType ?? "",
            wrap: (identifier) => (sample ? sample.wrap(identifier) : identifier),
        });
    }

    /** The columns of a table as plain data, which is what the comparison works with. */
    private async columnsOf(table: Node): Promise<DiffColumn[]> {
        const children = await table.getChildren();
        return children
            .filter((child) => child instanceof ColumnNode)
            .map((child) => {
                const column = child as ColumnNode;
                return { label: column.label, type: column.type, table: column.table };
            });
    }

}
