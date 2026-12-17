import { ModelType } from "@/common/constants";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { ProfileLifecycle } from "@/service/profileLifecycle";
import { QueryFiles } from "@/service/queryFiles";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { Node } from "../interface/node";
import { InfoNode } from "../other/infoNode";
import { QueryNode } from "./queryNode";

export class QueryGroup extends Node {
    public contextValue = ModelType.QUERY_GROUP;
    public iconPath = new vscode.ThemeIcon("code");

    constructor(readonly parent: Node) {
        super(vscode.l10n.t("Query"));
        this.init(parent);
    }

    public async getChildren(): Promise<Node[]> {
        const queries: QueryNode[] = [];
        for (const legacy of [false, true]) {
            const folder = QueryFiles.folder(this, legacy);
            if (!folder || !existsSync(folder)) continue;
            for (const entry of readdirSync(folder, { withFileTypes: true })) {
                if (!entry.isFile() || !entry.name.endsWith(".sql")) continue;
                if (legacy && !QueryFiles.visible(path.join(folder, entry.name), this)) continue;
                queries.push(new QueryNode(entry.name.slice(0, -4), this, legacy));
            }
        }
        return queries.length ? queries : [new InfoNode(vscode.l10n.t("There is no saved query."))];
    }

    public async add() {
        const name = await vscode.window.showInputBox({ placeHolder: vscode.l10n.t("Input new name") });
        if (!name || !ProfileLifecycle.canExecute(this)) return;
        const file = QueryFiles.destination(this, name);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, "", { flag: "wx", mode: 0o600 });
        DbTreeDataProvider.refresh(this);
    }
}
