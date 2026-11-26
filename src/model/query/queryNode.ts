import { Constants, ModelType } from "@/common/constants";
import { FileManager } from "@/common/filesManager";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { QueryUnit } from "@/service/queryUnit";
import { readFileSync, renameSync } from "fs";
import * as vscode from "vscode";
import { TreeItemCollapsibleState } from "vscode";
import { Node } from "../interface/node";
import { ConnectionManager } from "@/service/connectionManager";

export class QueryNode extends Node {
    public contextValue = ModelType.QUERY;
    public iconPath = new vscode.ThemeIcon("code")
    public dataId?: string;
    public content?: string;
    constructor(public name: string, readonly parent: Node, dataId?: string) {
        super(name)
        if (dataId) {
            this.dataId = dataId // 云端数据ID
        }
        this.init(parent)
        this.collapsibleState = TreeItemCollapsibleState.None
        this.command = {
            command: "airdb.query.open",
            title: vscode.l10n.t("Open Query"),
            arguments: [this, true],
        }
    }

    public async getInfo() {
        this.content = readFileSync(this.getFilePath(), 'utf8')
        return this.content
    }

    public async run() {
        const content = readFileSync(this.getFilePath(), 'utf8')
        ConnectionManager.changeActive(this)
        QueryUnit.runQuery(content, this)
    }

    public async open() {
        await vscode.window.showTextDocument(
            await vscode.workspace.openTextDocument(this.getFilePath())
        );
        ConnectionManager.changeActive(this)
    }

    public async rename() {
        vscode.window.showInputBox({ placeHolder: vscode.l10n.t("Input new name") }).then(async newName => {
            if (newName) {
                renameSync(this.getFilePath(), this.getFilePath(newName))
                DbTreeDataProvider.refresh(this.parent)
            }
        })
    }

    private getFilePath(newName?: string): string {
        return `${FileManager.storagePath}/query/${this.getConnectId({ withSchema: true })}/${newName || this.name}.sql`;
    }



}