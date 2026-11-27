import * as vscode from "vscode";
import { ConnectionNode } from "@/model/database/connectionNode";
import { ColumnNode } from "@/model/other/columnNode";
import { FunctionNode } from "@/model/main/function";
import { FunctionGroup } from "@/model/main/functionGroup";
import { ProcedureNode } from "@/model/main/procedure";
import { ProcedureGroup } from "@/model/main/procedureGroup";
import { TableGroup } from "@/model/main/tableGroup";
import { TableNode } from "@/model/main/tableNode";
import { TriggerNode } from "@/model/main/trigger";
import { TriggerGroup } from "@/model/main/triggerGroup";
import { UserGroup } from "@/model/database/userGroup";
import { UserNode } from "@/model/database/userNode";
import { ViewGroup } from "@/model/main/viewGroup";
import { ViewNode } from "@/model/main/viewNode";
import { ESIndexNode } from "@/model/es/model/esIndexNode";
import { SchemaNode } from "@/model/database/schemaNode";
import { DiffService } from "@/service/diff/diffService";
import { ServiceManager } from "@/service/serviceManager";
import type { CommandDefinition, CommandDeps } from "./registry";

/**
 * Everything that acts on a database object: tables, columns, views, procedures, functions,
 * triggers and users - their templates, their source, their removal - plus export, import,
 * structure diff and the mock data runner.
 */
export function objectCommands(deps: CommandDeps): CommandDefinition {
    const { serviceManager } = deps;
    return {
        'dbclient.struct.diff': () => {
            new DiffService().startDiff(serviceManager.provider);
        },
        'dbclient.data.export': (node: SchemaNode | TableNode) => {
            ServiceManager.getDumpService(node.dbType!).dump(node, true);
        },
        'dbclient.struct.export': (node: SchemaNode | TableNode) => {
            ServiceManager.getDumpService(node.dbType!).dump(node, false);
        },
        'dbclient.document.generate': (node: SchemaNode | TableNode) => {
            ServiceManager.getDumpService(node.dbType!).generateDocument(node);
        },
        'dbclient.data.import': (node: SchemaNode | ConnectionNode) => {
            const importService = ServiceManager.getImportService(node.dbType!);
            vscode.window.showOpenDialog({
                filters: importService.filter(),
                canSelectMany: false,
                openLabel: 'Select sql file to import',
                canSelectFiles: true,
                canSelectFolders: false
            }).then((filePath) => {
                if (filePath) {
                    importService.importSql(filePath[0].fsPath, node);
                }
            });
        },
        'dbclient.mock.table': (tableNode: TableNode) => {
            serviceManager.mockRunner.create(tableNode);
        },
        'dbclient.mock.run': () => {
            serviceManager.mockRunner.runMock();
        },
        'dbclient.change.user': (userNode: UserNode) => {
            userNode.changePasswordTemplate();
        },
        'dbclient.user.grant': (userNode: UserNode) => {
            userNode.grandTemplate();
        },
        'dbclient.user.sql': (userNode: UserNode) => {
            userNode.selectSqlTemplate();
        },
        'dbclient.show.esIndex': (indexNode: ESIndexNode) => {
            indexNode.viewData();
        },
        'dbclient.table.truncate': (tableNode: TableNode) => {
            tableNode.truncateTable();
        },
        'dbclient.table.drop': (tableNode: TableNode) => {
            tableNode.dropTable();
        },
        'dbclient.table.source': (tableNode: TableNode) => {
            if (tableNode) {
                tableNode.showSource();
            }
        },
        'dbclient.view.source': (tableNode: TableNode) => {
            if (tableNode) {
                tableNode.showSource();
            }
        },
        'dbclient.table.pin': (tableNode: TableNode) => {
            if (tableNode) {
                tableNode.pin(tableNode);
            }
        },
        'dbclient.table.unpin': (tableNode: TableNode) => {
            if (tableNode) {
                tableNode.unpin(tableNode);
            }
        },
        'dbclient.column.up': (columnNode: ColumnNode) => {
            columnNode.moveUp();
        },
        'dbclient.column.down': (columnNode: ColumnNode) => {
            columnNode.moveDown();
        },
        'dbclient.column.add': (tableNode: TableNode) => {
            tableNode.addColumnTemplate();
        },
        'dbclient.column.update': (columnNode: ColumnNode) => {
            columnNode.updateColumnTemplate();
        },
        'dbclient.column.drop': (columnNode: ColumnNode) => {
            columnNode.dropColumnTemplate();
        },
        'dbclient.table.find': (tableNode: TableNode) => {
            tableNode.openInNew();
        },
        'dbclient.table.filter': (tableGroup: TableGroup) => {
            tableGroup.filterTable();
        },
        'dbclient.table.design': (tableNode: TableNode) => {
            tableNode.designTable();
        },
        'dbclient.show.procedure': (procedureNode: ProcedureNode) => {
            procedureNode.showSource();
        },
        'dbclient.show.function': (functionNode: FunctionNode) => {
            functionNode.showSource();
        },
        'dbclient.show.trigger': (triggerNode: TriggerNode) => {
            triggerNode.showSource();
        },
        'dbclient.template.sql': (tableNode: TableNode) => {
            tableNode.selectSqlTemplate();
        },
        'dbclient.template.table': (tableGroup: TableGroup) => {
            tableGroup.createTemplate();
        },
        'dbclient.template.procedure': (procedureGroup: ProcedureGroup) => {
            procedureGroup.createTemplate();
        },
        'dbclient.template.view': (viewGroup: ViewGroup) => {
            viewGroup.createTemplate();
        },
        'dbclient.template.trigger': (triggerGroup: TriggerGroup) => {
            triggerGroup.createTemplate();
        },
        'dbclient.template.function': (functionGroup: FunctionGroup) => {
            functionGroup.createTemplate();
        },
        'dbclient.template.user': (userGroup: UserGroup) => {
            userGroup.createTemplate();
        },
        'dbclient.delete.user': (userNode: UserNode) => {
            userNode.drop();
        },
        'dbclient.delete.view': (viewNode: ViewNode) => {
            viewNode.drop();
        },
        'dbclient.delete.procedure': (procedureNode: ProcedureNode) => {
            procedureNode.drop();
        },
        'dbclient.delete.function': (functionNode: FunctionNode) => {
            functionNode.drop();
        },
        'dbclient.delete.trigger': (triggerNode: TriggerNode) => {
            triggerNode.drop();
        },
    };
}
