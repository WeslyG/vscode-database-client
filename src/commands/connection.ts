import * as vscode from "vscode";
import { Console } from "@/common/Console";
import { CodeCommand } from "@/common/constants";
import { ConnectionNode } from "@/model/database/connectionNode";
import { SchemaNode } from "@/model/database/schemaNode";
import { CopyAble } from "@/model/interface/copyAble";
import { Node } from "@/model/interface/node";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { HistoryNode } from "@/provider/history/historyNode";
import { DatabaseCache } from "@/service/common/databaseCache";
import type { CommandDefinition, CommandDeps } from "./registry";

/**
 * The connection list itself: refreshing it, sorting it, adding and editing connections,
 * and the database level actions (create, drop, truncate, activate).
 */
export function connectionCommands(deps: CommandDeps): CommandDefinition {
    const { serviceManager, context } = deps;
    return {
        [CodeCommand.Refresh]: async (node: Node) => {
        if (node) {
            await node.getChildren(true);
        } else {
            DatabaseCache.clearCache();
        }
        DbTreeDataProvider.refresh(node);
        },
        [CodeCommand.RecordHistory]: (sql: string, costTime: number) => {
        serviceManager.historyService.recordHistory(sql, costTime);
        },
        'dbclient.history.open': () => serviceManager.historyService.showHistory(),
        'dbclient.setting.open': () => {
        serviceManager.settingService.open();
        },
        'dbclient.server.info': (connectionNode: ConnectionNode) => {
        serviceManager.statusService.show(connectionNode);
        },
        'dbclient.name.copy': (copyAble: CopyAble) => {
        copyAble.copyName();
        },
        'dbclient.tree.sort': async () => {
            const current = DbTreeDataProvider.sortMode();
            const items = [
                { label: vscode.l10n.t("Connection name"), description: "A → Z", mode: "name" as const },
                { label: vscode.l10n.t("Database type"), description: "MySQL, PostgreSQL, …", mode: "type" as const },
                { label: vscode.l10n.t("Recently connected"), description: vscode.l10n.t("newest first"), mode: "recent" as const },
            ].map((item) => ({ ...item, picked: item.mode == current }));
            const picked = await vscode.window.showQuickPick(items, {
                title: vscode.l10n.t("Sort connections"),
                placeHolder: vscode.l10n.t("How should the connection list be ordered?"),
            });
            if (!picked) return;
            await DbTreeDataProvider.setSortMode(picked.mode);
        },
        'dbclient.connection.add': () => {
            serviceManager.connectService.openConnect(serviceManager.provider);
        },
        'dbclient.connection.edit': (connectionNode: ConnectionNode) => {
            serviceManager.connectService.openConnect(connectionNode.provider!, connectionNode);
        },
        'dbclient.connection.config': () => {
            return serviceManager.connectService.openConfig();
        },
        'dbclient.connection.open': (connectionNode: ConnectionNode) => {
            return connectionNode.provider!.openConnection(connectionNode);
        },
        'dbclient.connection.disable': (connectionNode: ConnectionNode) => {
            return connectionNode.provider!.disableConnection(connectionNode);
        },
        'dbclient.connection.delete': (connectionNode: ConnectionNode) => {
            connectionNode.deleteConnection(context);
        },
        'dbclient.host.copy': (connectionNode: ConnectionNode) => {
            connectionNode.copyName();
        },
        'dbclient.log.show': () => Console.show(),
        'dbclient.db.active': () => {
            serviceManager.provider.activeDb();
        },
        'dbclient.db.truncate': (databaseNode: SchemaNode) => {
            databaseNode.truncateDb();
        },
        'dbclient.database.add': (connectionNode: ConnectionNode) => {
            connectionNode.createDatabase();
        },
        'dbclient.db.drop': (databaseNode: SchemaNode) => {
            databaseNode.dropDatatabase();
        },
        'dbclient.history.view': (historyNode: HistoryNode) => {
        historyNode.view();
        },
        'dbclient.connection.terminal': (node: Node) => node.openTerminal(),
    };
}
