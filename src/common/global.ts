"use strict";
import * as vscode from "vscode";
import { Node } from "../model/interface/node";
import { Constants } from "./constants";
import { join } from "path";
import { AvailabilityRegistry } from "../service/connect/availability";

export class Global {

    public static context: vscode.ExtensionContext;
    private static mysqlStatusBarItem: vscode.StatusBarItem;

    public static getExtPath(...paths: string[]) {
        return join(Global.context.extensionPath, ...paths)
    }

    public static updateStatusBarItems(activeConnection: Node) {
        if (!Global.mysqlStatusBarItem) {
            Global.mysqlStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
            Global.mysqlStatusBarItem.show();
        }
        Global.renderStatusBar(activeConnection);
    }

    /**
     * The active connection, with its reachability: a broken link and the reason when the
     * server did not answer, so a dead connection is visible without opening the tree.
     */
    private static renderStatusBar(activeConnection: Node) {
        const item = Global.mysqlStatusBarItem;
        if (!item || !activeConnection) {
            return;
        }
        const snapshot = AvailabilityRegistry.get(activeConnection.getConnectId());
        const suffix = activeConnection.schema ? ` $(schema) ${activeConnection.schema}` : "";
        if (snapshot.state === "offline") {
            item.text = `$(debug-disconnect) ${activeConnection.getHost()}${suffix} offline`;
            item.tooltip = `${snapshot.lastError || "no answer"}\n\nClick to retry.`;
            item.command = "dbclient.connection.open";
            item.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
            return;
        }
        if (snapshot.state === "connecting") {
            item.text = `$(loading~spin) ${activeConnection.getHost()}${suffix}`;
            item.tooltip = "Connecting…";
            item.command = "dbclient.db.active";
            item.backgroundColor = undefined;
            return;
        }
        item.text = `$(server) ${activeConnection.getHost()}${suffix}`;
        item.tooltip = `${activeConnection.dbType} at ${activeConnection.getHost()}`;
        item.command = "dbclient.db.active";
        item.backgroundColor = undefined;
    }

    /**
     * get configuration from vscode setting.
     * @param key config key
     */
    public static getConfig<T>(key: string,defaultValue?:any): T {
        return vscode.workspace.getConfiguration(Constants.CONFIG_PREFIX).get<T>(key,defaultValue);
    }

    /**
     * update mysql config for vscode.
     * @param name  config name
     * @param value config value 
     */
    public static async updateConfig(name: string, value: unknown) {
        await vscode.workspace.getConfiguration(Constants.CONFIG_PREFIX).update(name, value, true)
    }

}