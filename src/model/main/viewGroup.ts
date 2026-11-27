import { Util } from "@/common/util";
import { ThemeColor, ThemeIcon } from "vscode";
import { ModelType } from "../../common/constants";
import { QueryUnit } from "../../service/queryUnit";
import { Node } from "../interface/node";
import { InfoNode } from "../other/infoNode";
import { TableNode } from "./tableNode";
import { TableGroup } from "./tableGroup";
import { ViewNode } from "./viewNode";
import { TableMeta } from "@/common/typeDef";
import * as vscode from 'vscode';

export class ViewGroup extends Node {

    public iconPath=new ThemeIcon("menu")
    public contextValue = ModelType.VIEW_GROUP
    public pinedTables: string[] = [];
    constructor(readonly parent: Node) {
        super(vscode.l10n.t("View"))
        this.init(parent)
        if(Util.supportColorIcon()){
            this.iconPath=new ThemeIcon("menu",new ThemeColor("problemsWarningIcon.foreground"))
        }
    }

    public async pinTable(table: string) {
        if (!this.pinedTables.includes(table)) {
            this.pinedTables.push(table);
        }
        this.reload();
    }

    public async unpinTable(table: string) {
        this.pinedTables = this.pinedTables.filter(ele => ele !== table);
        this.reload();
    }

    public async reload() {
        await this.getChildren(false);
        this.provider?.reload(this);
    }

    public async getChildren(isRresh: boolean = false): Promise<Node[]> {

        let tableNodes = this.getChildCache();
        if (tableNodes && !isRresh) {
            return tableNodes;
        }
        return this.execute<TableMeta[]>(
            this.dialect!.showViews(this.schema))
            .then((tables) => {
                tableNodes = tables.map<TableNode>((table) => {
                    return new ViewNode(table, this as unknown as TableGroup);
                });
                if (tableNodes.length == 0) {
                    tableNodes = [new InfoNode(vscode.l10n.t("This schema has no views"))];
                }
                this.setChildCache(tableNodes);
                return tableNodes;
            })
            .catch((err) => {
                return [new InfoNode(err)];
            });
    }

    public async createTemplate() {

        QueryUnit.showSQLTextDocument(this, this.dialect!.viewTemplate(), 'create-view-template.sql')

    }

}
