import { Global } from "@/common/global"
import { Node } from "@/model/interface/node"
import { TableNode } from "@/model/main/tableNode"
import { ColumnNode } from "@/model/other/columnNode"
import { DbTreeDataProvider } from "@/provider/treeDataProvider"
import { ViewManager } from "@/common/viewManager"

import { ProfileLifecycle } from "../profileLifecycle";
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
    option: StartMessage;
    sqlList: SqlDiffItem[];
}

export class DiffService {
    startDiff(provider: DbTreeDataProvider) {

        ViewManager.createWebviewPanel({
            path: "app", title: "Struct Sync",
            splitView: false, iconPath: Global.getExtPath("resources", "icon", "diagram.svg"),
            eventHandler: (handler => {
                let compared: Node | undefined;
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
                    const data = {
                        nodes: nodes.map(({ uid, label }) => ({ uid, label })),
                        databaseList: Object.fromEntries(Object.entries(databaseList).map(([uid, targets]) =>
                            [uid, targets.map(node => ({ label: node.label, uid: node.cacheId() }))])),
                    };
                    handler.emit('structDiffData', data)
                }).on<StartMessage>("start", async (opt) => {
                    compared = undefined;
                    const from = Node.nodeCache[opt.from.db?.uid];
                    const to = Node.nodeCache[opt.to.db?.uid];
                    if (!from || !to) {
                        handler.emit("error", ProfileLifecycle.closedMessage());
                        return;
                    }
                    const fromTables = await new TableGroup(from).getChildren()
                    const toTables = await new TableGroup(to).getChildren()
                    const sqlList = await this.compareTables(fromTables, toTables);
                    compared = from;
                    handler.emit("compareResult", { sqlList })
                }).on<SyncMessage>("sync", async ({ option, sqlList }) => {

                    const dbNode = Node.nodeCache[option.from.db?.uid];
                    try {
                        if (!compared || dbNode !== compared) throw new Error(ProfileLifecycle.closedMessage());
                        await QueryUnit.saveGrid(dbNode, sqlList.map(({ sql }) => ({ sql })))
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
