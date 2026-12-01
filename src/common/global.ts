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
            // right side: it is a notification about what the extension is doing, and it must
            // not push the file and source-control items around
            Global.mysqlStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
            Global.mysqlStatusBarItem.show();
        }
        Global.renderStatusBar(activeConnection);
    }

    /**
     * Puts a share or a file server in the status bar when it is dead.
     *
     * A database connection gets there through the editor it backs, but a file tree has no
     * active editor: without this a share that stopped answering said nothing outside the
     * panel. The item is red, carries the reason and opens the connection when clicked.
     */
    public static showDeadFileTree(node: Node): boolean {
        const snapshot = AvailabilityRegistry.get(node.getConnectId());
        if (snapshot.state !== "offline") {
            return false;
        }
        if (!Global.mysqlStatusBarItem) {
            Global.mysqlStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
        }
        const item = Global.mysqlStatusBarItem;
        item.text = `$(debug-disconnect) ${node.label || node.getHost()} offline`;
        item.tooltip = `${snapshot.lastError || "no answer"}\n\nClick to try again.`;
        item.command = "dbclient.connection.open";
        item.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
        item.show();
        return true;
    }

    /** Takes the status bar item away again, when the connection it warned about is back. */
    public static hideStatusBar(): void {
        Global.mysqlStatusBarItem?.hide();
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
        item.show();
        const snapshot = AvailabilityRegistry.get(activeConnection.getConnectId());
        const suffix = activeConnection.schema ? ` $(schema) ${activeConnection.schema}` : "";
        const name = String(activeConnection.label || activeConnection.getHost());
        if (snapshot.state === "offline") {
            item.text = `$(debug-disconnect) ${name} offline`;
            item.tooltip = `${snapshot.lastError || "no answer"}\n\nClick to retry.`;
            item.command = "dbclient.connection.open";
            item.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
            return;
        }
        if (snapshot.state === "connecting") {
            item.text = `$(loading~spin) ${name} connecting…${suffix}`;
            item.tooltip = "Connecting…";
            item.command = "dbclient.db.active";
            item.backgroundColor = undefined;
            return;
        }
        item.text = `$(server) ${name}${suffix}`;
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