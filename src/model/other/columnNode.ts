import { ColumnMeta } from "@/common/typeDef";
import { Console } from "@/common/Console";
import { MockRunner } from "@/service/mock/mockRunner";
import * as vscode from "vscode";
import { DatabaseType, ModelType, Template } from "../../common/constants";
import { Util } from "../../common/util";
import { DbTreeDataProvider } from "../../provider/treeDataProvider";
import { QueryUnit } from "../../service/queryUnit";
import { CopyAble } from "../interface/copyAble";
import { Node } from "../interface/node";
import { NodeUtil } from "../nodeUtil";

export class ColumnNode extends Node implements CopyAble {
    public type!: string;
    public contextValue: string = ModelType.COLUMN;
    public isPrimaryKey = false;
    constructor(public readonly table: string, readonly column: ColumnMeta, readonly parent: Node, readonly index: number) {
        super(column.name)
        this.init(parent)
        this.buildInfo()
        if (this.isPrimaryKey) {
            if(Util.supportColorIcon()){
                this.iconPath = new vscode.ThemeIcon("key", new vscode.ThemeColor('charts.yellow'));
            }else{
                this.iconPath = new vscode.ThemeIcon("key");
            }
        } else {
            this.iconPath = new vscode.ThemeIcon("symbol-field");
        }
        this.command = {
            command: "dbclient.column.update",
            title: vscode.l10n.t("Update Column Statement"),
            arguments: [this, true],
        }
    }
    public copyName(): void {
        Util.copyToBoard(this.column.name)
    }

    private buildInfo() {
        if(!this.column.simpleType){
            this.column.simpleType=this.column.type
        }
        // sqlite
        if(this.column.pk=='1'){
            this.isPrimaryKey=true;
            MockRunner.primaryKeyMap[this.parent.cacheId()] = this.column.name
            this.column.isPrimary=true;
        }
        if (this.column.extra == 'auto_increment') {
            this.column.isAutoIncrement = true;
        }
        // CQL has no nullable flag in system_schema and refuses to project a constant,
        // so the key parts are the not-null ones and everything else may be null.
        if (this.column.nullable == undefined) {
            const key = String(this.column.key || '')
            this.column.nullable = (key == 'partition_key' || key == 'clustering') ? 'NO' : 'YES'
        }
        this.column.allowNull = this.column.nullable == 'YES'
        this.type = `${this.column.type}`
        this.description = `${this.column.type} ${this.column.comment||''}`
        this.tooltip = `${this.label} ${this.column.comment}
${this.column.type} ${this.column.nullable == "YES" ? "Nullable" : "NotNull"}`
        const columnKey: string = this.column.key;
        switch (columnKey) {
            case 'UNI':
            case 'UNIQUE':
                this.column.isUnique = true;
                return "UniqueKey";
            case 'MUL': return "IndexKey";
            case 'PRI':
            case 'PRIMARY KEY':
            // Cassandra reports the key role instead of a generic "PRI".
            case 'partition_key':
            case 'clustering':
                this.isPrimaryKey = true
                MockRunner.primaryKeyMap[this.parent.cacheId()] = this.column.name
                this.column.isPrimary = true
                return "PrimaryKey";
        }
        return '';
    }


    public async getChildren(): Promise<Node[]> {
        return [];
    }

    public updateColumnTemplate() {
        QueryUnit.showSQLTextDocument(this, this.dialect!.updateColumn(this.table, this.column.name, this.column.type, this.column.comment, this.column.nullable), Template.alter);

    }
    public async dropColumnTemplate() {

        const dropSql = `ALTER TABLE \n\t${this.wrap(this.table)} DROP COLUMN ${this.wrap(this.column.name)};`;
        await QueryUnit.showSQLTextDocument(this, dropSql, Template.alter);
        Util.confirm(vscode.l10n.t(`Are you sure you want to drop column {0} ? `, this.column.name), async () => {
            this.execute(dropSql).then(() => {
                NodeUtil.clearChildCache(this.parent)
                DbTreeDataProvider.refresh(this.parent);
            })
        })

    }


    public async moveDown() {
        this.check()
        const columns = (await this.parent.getChildren()) as ColumnNode[]
        const afterColumnNode = columns[this.index + 1];
        if (!afterColumnNode) {
            vscode.window.showErrorMessage(vscode.l10n.t("Column is at last."))
            return;
        }
        const sql = `ALTER TABLE ${this.wrap(this.schema)}.${this.wrap(this.table)} MODIFY COLUMN ${this.wrap(this.column.name)} ${this.column.type} AFTER ${this.wrap(afterColumnNode.column.name)};`
        await this.execute(sql)
        NodeUtil.clearChildCache(this.parent)
        DbTreeDataProvider.refresh(this.parent)
    }
    public async moveUp() {
        this.check()
        const columns = (await this.parent.getChildren()) as ColumnNode[]
        const beforeColumnNode = columns[this.index - 1];
        if (!beforeColumnNode) {
            vscode.window.showErrorMessage(vscode.l10n.t("Column is at first."))
            return;
        }
        const sql = `ALTER TABLE ${this.wrap(this.schema)}.${this.wrap(this.table)} MODIFY COLUMN ${this.wrap(beforeColumnNode.column.name)} ${beforeColumnNode.column.type} AFTER ${this.wrap(this.column.name)};`
        await this.execute(sql)
        NodeUtil.clearChildCache(this.parent)
        DbTreeDataProvider.refresh(this.parent)
    }

    check() {
        if (this.dbType == DatabaseType.MYSQL || !this.dbType) {
            return;
        }
        const error = new Error(vscode.l10n.t("Only mysql support change column position."));
        // Already surfaced here; the command wrapper must not repeat it.
        Console.reportError(error);
        throw error;
    }

}
