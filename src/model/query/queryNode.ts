import { ModelType } from "@/common/constants";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { QueryUnit } from "@/service/queryUnit";
import { QueryFiles } from "@/service/queryFiles";
import { constants, copyFileSync, mkdirSync, readFileSync, renameSync } from "fs";
import { dirname } from "path";
import * as vscode from "vscode";
import { Node } from "../interface/node";
import { ConnectionManager } from "@/service/connectionManager";

export class QueryNode extends Node {
    public contextValue = ModelType.QUERY;
    public iconPath = new vscode.ThemeIcon("code");
    public content?: string;

    constructor(public name: string, readonly parent: Node, private legacy = false) {
        super(name);
        this.init(parent);
        this.collapsibleState = vscode.TreeItemCollapsibleState.None;
        this.command = {
            command: "dbclient.query.open",
            title: vscode.l10n.t("Open Query"),
            arguments: [this, true],
        };
    }

    private get file(): string {
        return QueryFiles.path(this, this.name, this.legacy);
    }

    public async getInfo() {
        this.content = readFileSync(this.file, "utf8");
        return this.content;
    }

    public async run() {
        const owner = await QueryFiles.choose(this.file, this);
        if (!owner) return;
        const content = readFileSync(this.file, "utf8");
        ConnectionManager.changeActive(owner);
        return QueryUnit.runQuery(content, owner);
    }

    public async open() {
        const owner = await QueryFiles.choose(this.file, this);
        if (!owner) return;
        const document = await vscode.workspace.openTextDocument(this.file);
        await vscode.window.showTextDocument(document);
        if (QueryFiles.lookup(document) === owner) ConnectionManager.changeActive(owner);
    }

    public async rename() {
        const name = await vscode.window.showInputBox({ placeHolder: vscode.l10n.t("Input new name") });
        if (!name || name === this.name || !await QueryFiles.choose(this.file, this)) return;
        const destination = QueryFiles.destination(this, name);
        mkdirSync(dirname(destination), { recursive: true });
        // Reserve the new name exclusively with a complete copy. The final
        // rename preserves any concurrent edit to the source and its metadata.
        // If it fails, the original and its copy are both still readable.
        copyFileSync(this.file, destination, constants.COPYFILE_EXCL);
        renameSync(this.file, destination);
        DbTreeDataProvider.refresh(this.parent);
    }
}
