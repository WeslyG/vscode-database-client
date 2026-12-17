import { TableGroup } from "@/model/main/tableGroup"
import { ViewGroup } from "@/model/main/viewGroup"
import { ViewNode } from "@/model/main/viewNode"
import * as vscode from "vscode";
import { Node } from "../../model/interface/node"
import { TableNode } from "../../model/main/tableNode"
import * as dateFormat from 'date-format';
import { FunctionGroup } from "@/model/main/functionGroup"
import { ProcedureGroup } from "@/model/main/procedureGroup"
import { TriggerGroup } from "@/model/main/triggerGroup"
import { ModelType } from "@/common/constants"
import { Progress } from "@/common/progress"
import mysqldump, { DumpOptions, Options } from './mysql/main'
import { Global } from "@/common/global"
import { SchemaNode } from "@/model/database/schemaNode"
import { DumpDocument as GenerateDocument } from "./generateDocument"
import { createWriteStream } from "fs"
import { ColumnNode } from "@/model/other/columnNode"
import { Console } from "@/common/Console"
const supported = new Set<string>([ModelType.TABLE, ModelType.VIEW, ModelType.PROCEDURE, ModelType.FUNCTION, ModelType.TRIGGER]);

export class DumpService {

    public async dump(node: Node, withData: boolean) {

        let nodes: vscode.QuickPickItem[] = []
        if (node instanceof TableNode || node instanceof ViewNode) {
            nodes = [{ label: node.table, description: node.contextValue }]
        } else {
            const tableList = await new TableGroup(node).getChildren();
            let childrenList = [...tableList]
            if (Global.getConfig("showView")) {
                childrenList.push(...(await new ViewGroup(node).getChildren()))
            }
            if (Global.getConfig("showProcedure")) {
                childrenList.push(...(await new ProcedureGroup(node).getChildren()))
            }
            if (Global.getConfig("showFunction")) {
                childrenList.push(...(await new FunctionGroup(node).getChildren()))
            }
            if (Global.getConfig("showTrigger")) {
                childrenList.push(...(await new TriggerGroup(node).getChildren()))
            }
            const pickItems = childrenList.filter(item => item.contextValue && supported.has(item.contextValue))
                .map(node => { return { label: node.label, description: node.contextValue, picked: true }; });
            if (!pickItems.length) return;
            const picked = await vscode.window.showQuickPick(pickItems, { canPickMany: true, matchOnDescription: true, ignoreFocusOut: true })
            if (!picked?.length) {
                return;
            }
            nodes = picked.filter(item => item.description && supported.has(item.description));
            if (!nodes.length) return;
        }

        const folderPath = await this.triggerSave(node);
        if (folderPath) {
            await this.dumpData(node, folderPath.fsPath, withData, nodes);
        }
    }

    protected triggerSave(node: Node) {
        const tableName = node instanceof TableNode ? node.table : null;
        const exportSqlName = `${tableName ? tableName : ''}_${dateFormat.asString('yyyy-MM-dd_hhmmss', new Date())}_${node.schema}.sql`;

        return vscode.window.showSaveDialog({ saveLabel: "Select export file path", defaultUri: vscode.Uri.file(exportSqlName), filters: { 'sql': ['sql'] } });
    }

    private dumpData(node: Node, dumpFilePath: string, withData: boolean, items: vscode.QuickPickItem[]): Promise<void> {

        const tables = items.filter(item => item.description == ModelType.TABLE).map(item => item.label)
        const viewList = items.filter(item => item.description == ModelType.VIEW).map(item => item.label)
        const procedureList = items.filter(item => item.description == ModelType.PROCEDURE).map(item => item.label)
        const functionList = items.filter(item => item.description == ModelType.FUNCTION).map(item => item.label)
        const triggerList = items.filter(item => item.description == ModelType.TRIGGER).map(item => item.label)

        const dumpOptions: DumpOptions = {
            withDatabase: node instanceof SchemaNode,
            tables, viewList, procedureList, functionList, triggerList
        };
        if (!withData) {
            dumpOptions.data = false;
        }
        const option: Options = {
            dump: dumpOptions,
            dumpToFile: dumpFilePath,
        };
        // The dump runs inside the library and cannot be interrupted, so the notification is
        // honest: it names the database, it is not cancellable, and a failure goes to the same
        // window as every other error instead of the log alone.
        return Progress.run(vscode.l10n.t("Dumping {0}_{1}…", node.getHost(), node.schema), async () => {
            await mysqldump(option, node);
        }, { delayMs: 300 }).then(() => {
            vscode.window.showInformationMessage(
                vscode.l10n.t(`Backup {0}_{1} success!`, node.getHost(), node.schema),
            'open').then(action => {
                if (action == 'open') {
                    vscode.commands.executeCommand('vscode.open', vscode.Uri.file(dumpFilePath));
                }
            })
        }).catch((error: unknown) => Console.reportError(error, 'Backup failed'))

    }

    public async generateDocument(node: Node) {

        const exportSqlName = `${dateFormat.asString('yyyy-MM-dd_hhmmss', new Date())}_${node.schema}.docx`;

        vscode.window.showSaveDialog({ saveLabel: vscode.l10n.t("Select export file path"), defaultUri: vscode.Uri.file(exportSqlName), filters: { 'docx': ['docx'] } }).then(async (generatePath) => {
            if (generatePath) {
                const nodes = await new TableGroup(node).getChildren();
                // officegen is CommonJS: webpack exposes the factory as the default export
                const officegenModule = await import('officegen')
                const officegen = officegenModule.default
                var docx = officegen('docx')
                docx.on('finalize', (written) => {
                    Console.debug(`Word file created: ${written} bytes`)
                })
                docx.on('error', (err) => {
                    Console.reportError(err, 'Word export')
                })
                let data = []
                for (const tableNode of nodes) {
                    data.push({
                        type: 'text',
                        val: tableNode.label
                    },
                    {
                        type: 'table',
                        val: [
                            GenerateDocument.header,
                            ...(await tableNode.getChildren() as ColumnNode[]).map((child) => {
                                const column = child.column;
                                return [
                                    child.label, child.type, column.comment, child.isPrimaryKey ? 'YES' : '', column.nullable,
                                    column.defaultValue
                                ]
                            })
                        ],
                        opt: GenerateDocument.tableStyle
                    },
                    {
                        type: 'linebreak'
                    }, {
                        type: 'linebreak'
                    })
                }
                docx.createByJson(data)
                var out = createWriteStream(generatePath.fsPath)
                out.on('error', function (err) {
                    Console.reportError(err, 'Word export')
                })
                out.on("close", () => {
                    vscode.window.showInformationMessage(vscode.l10n.t(`Generate {0} document success!`, node.schema), 'open').then(action => {
                        if (action == 'open') {
                            vscode.commands.executeCommand('vscode.open', generatePath);
                        }
                    })
                })
                docx.generate(out)
            }
        })

    }

}
