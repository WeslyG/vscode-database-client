import { ColumnMeta, TableMeta } from "@/common/typeDef"
import { Hanlder, ViewManager } from "@/common/viewManager"
import * as vscode from "vscode";
import { ConfigKey, DatabaseType, ModelType, Template } from "../../common/constants"
import { Global } from "../../common/global"
import { Util } from "../../common/util"
import { DbTreeDataProvider } from "../../provider/treeDataProvider"
import { ConnectionManager } from "../../service/connectionManager"
import { MockRunner } from "../../service/mock/mockRunner"
import { QueryUnit } from "../../service/queryUnit"
import { CopyAble } from "../interface/copyAble"
import { Node } from "../interface/node"
import { ColumnNode } from "../other/columnNode"
import { InfoNode } from "../other/infoNode"
import { NodeUtil } from "../nodeUtil"
import { TableGroup } from "./tableGroup"
import { AddColumnParam } from "../../service/dialect/param/addColumnParam"
import { UpdateColumnParam } from "../../service/dialect/param/updateColumnParam"

type DesignChange =
    | (AddColumnParam & { actionType: "addColumnSql" })
    | (UpdateColumnParam & { actionType: "updateColumnSql" })
    | { actionType: "execute"; sql: string }

export class TableNode extends Node implements CopyAble {

    public iconPath = new vscode.ThemeIcon("split-horizontal")
    public contextValue: string = ModelType.TABLE;
    public table: string;
    public pined: boolean = false;

    constructor(readonly meta: TableMeta, readonly parent: TableGroup) {
        super(`${meta.name}`)
        this.table = meta.name
        this.pined = meta.pined ?? false
        if (!this.pined) {
            this.iconPath=new vscode.ThemeIcon("split-horizontal");
        } else {
            this.iconPath=new vscode.ThemeIcon("pinned");
        }
        this.description = `${meta.comment || ''} ${(meta.rows != null) ? `Rows ${meta.rows}` : ''}`
        this.init(parent)
        this.tooltip = this.getToolTipe(meta)
        this.cacheSelf()
        this.command = {
            command: "dbclient.table.find",
            title: vscode.l10n.t("Run Select Statement"),
            arguments: [this, true],
        }

        // vscode.commands.executeCommand('setContext', 'table.pined', this.pined);
    }

    public async pin(table: TableNode) {
        if (this.pined) {
            this.parent?.unpinTable(this.table);
        } else {
            this.parent?.pinTable(this.table);
        }
    }

    public async unpin(table: TableNode) {
        this.pined = false;
        this.parent.unpinTable(this.table);
    }

    public async getChildren(isRresh: boolean = false): Promise<Node[]> {
        let columnNodes = this.getChildCache();
        if (columnNodes && !isRresh) {
            return columnNodes;
        }
        return this.execute<ColumnMeta[]>(this.dialect!.showColumns(this.schema, this.table))
            .then((columns) => {
                columnNodes = columns.map<ColumnNode>((column, index) => {
                    return new ColumnNode(this.table, column, this, index);
                });
                this.setChildCache(columnNodes)
                return columnNodes;
            })
            .catch((err) => {
                return [new InfoNode(err)];
            });
    }

    public addColumnTemplate() {
        QueryUnit.showSQLTextDocument(this, this.dialect!.addColumn(this.wrap(this.table)), Template.alter);
    }

    public async showSource(open = true): Promise<string | null> {
        let sql: string;
        if (this.dbType == DatabaseType.MYSQL || this.dbType == DatabaseType.SQLITE || this.dbType == DatabaseType.DORIS || this.dbType == DatabaseType.TDENGINE) {
            const sourceResule = await this.execute<Record<string, unknown>[]>(this.dialect!.showTableSource(this.schema, this.table))
            const sourceRow: Record<string, unknown> = sourceResule[0] || {};
            const sourceKey = Object.keys(sourceRow).find((key) => /create.*table/i.test(key));
            const sourceKeyValue = sourceKey ? sourceRow[sourceKey] : null;
            sql = (sourceRow['Create Table'] || sourceRow['create_table'] || sourceKeyValue || Object.values(sourceRow)[0] || "") as string;
            if (this.dbType == DatabaseType.SQLITE) {
                sql = sql.replace(/\\n/g, '\n');
            }
        } else if (this.dbType == DatabaseType.CASSANDRA) {
            const childs = (await this.getChildren()) as ColumnNode[];
            const keyNames = (kind: string) => childs
                .filter((child) => String(child.column.key || "") == kind)
                .sort((left, right) => Number(left.column.maxLength || 0) - Number(right.column.maxLength || 0))
                .map((child) => child.column.name);
            const partitionKeys = keyNames("partition_key");
            const clusteringKeys = keyNames("clustering");
            const columnLines = childs.map((child) => `    ${child.column.name} ${child.type}`);
            // one partition key needs no extra parentheses; a composite one does
            const partition = partitionKeys.length > 1 ? `(${partitionKeys.join(", ")})` : partitionKeys[0];
            const primaryKey = partitionKeys.length
                ? `,\n    PRIMARY KEY (${partition}${clusteringKeys.length ? `, ${clusteringKeys.join(", ")}` : ""})`
                : "";
            const tableName = this.schema ? `${this.schema}.${this.table}` : this.table;
            sql = `CREATE TABLE ${tableName} (\n${columnLines.join(",\n")}${primaryKey}\n);`;
        } else {
            const childs = await this.getChildren();
            sql = `CREATE TABLE ${this.table}(\n`
            for (let i = 0; i < childs.length; i++) {
                const child: ColumnNode = childs[i] as ColumnNode;
                if (i == childs.length - 1) {
                    sql += `    ${child.column.name} ${child.type}${child.isPrimaryKey ? ' PRIMARY KEY' : ''}\n`
                } else {
                    sql += `    ${child.column.name} ${child.type}${child.isPrimaryKey ? ' PRIMARY KEY' : ''},\n`
                }
            }
            sql += ")"
        }
        if (open) {
            QueryUnit.showSQLTextDocument(this, sql);
        }
        return sql;
    }

    public dropTable() {

        Util.confirm(vscode.l10n.t(`Are you sure you want to drop table {0} ? `, this.table), async () => {
            this.execute(`DROP TABLE ${this.wrap(this.table)}`).then(() => {
                NodeUtil.clearChildCache(this.parent)
                DbTreeDataProvider.refresh(this.parent);
                vscode.window.showInformationMessage(`Drop table ${this.table} success!`);
            });
        })

    }

    public truncateTable() {

        Util.confirm(vscode.l10n.t(`Are you sure you want to clear table {0} all data ?`, this.table), async () => {
            const truncateSql = this.dbType == DatabaseType.SQLITE ? `DELETE FROM ${this.wrap(this.table)}` : `truncate table ${this.wrap(this.table)}`;
            this.execute(truncateSql).then(() => {
                vscode.window.showInformationMessage(vscode.l10n.t(`Clear table {0} all data success!`, this.table));
            });
        })

    }

    public designTable() {

        const executeAndRefresh = async (sql: string, handler: Hanlder) => {
            try {
                await this.execute(sql)
                handler.emit("success")
            } catch (error) {
                handler.emit("error", vscode.l10n.t(error instanceof Error ? error.message : String(error)))
            }
        }
        let type = this.key + this.schema + '-design-' + this.table;
        ViewManager.createWebviewPanel({
            path: "app", title: vscode.l10n.t("Design Table") + this.table, type,
            splitView: false, iconPath: Global.getExtPath("resources", "icon", "dropper.svg"),
            eventHandler: (handler => {
                handler.on("init", () => {
                    handler.emit('route', 'design')
                }).on("route-design", async () => {
                    const result = await this.execute(this.dialect!.showIndex(this.schema, this.table))
                    let primaryKey: string | undefined;
                    const columnList = (await this.getChildren()).map((child) => {
                        const columnNode = child as ColumnNode;
                        if (columnNode.isPrimaryKey) {
                            primaryKey = columnNode.column.name;
                        }
                        columnNode.column.newColumnName = columnNode.column.name;
                        columnNode.column.editState = 0;
                        return columnNode.column;
                    });
                    handler.emit('design-data', { indexs: result, table: this.table, comment: this.meta.comment, columnList, primaryKey, dbType: this.dbType })
                }).on<{ newTableName: string; newComment: string }>("updateTable", async ({ newTableName, newComment }) => {
                    const sql = this.dialect!.updateTable({ table: this.table, newTableName, comment: this.meta.comment, newComment });
                    await executeAndRefresh(sql, handler)
                    NodeUtil.clearChildCache(this.parent)
                    this.table = newTableName;
                    this.meta.comment = newComment;
                    this.provider?.reload(this.parent)
                }).on<AddColumnParam>("addColumnSql", async (addColumnParam) => {
                    const sql = this.dialect!.addColumnSql(addColumnParam);
                    await executeAndRefresh(sql, handler)
                    NodeUtil.clearChildCache(this)
                    this.provider?.reload(this.parent)
                }).on<UpdateColumnParam>("updateColumnSql", async (updateColumnParam) => {
                    const sql = this.dialect!.updateColumnSql(updateColumnParam);
                    await executeAndRefresh(sql, handler)
                    NodeUtil.clearChildCache(this)
                    this.provider?.reload(this.parent)
                }).on<string>("dropIndex", async indexName => {
                    const sql = this.dialect!.dropIndex(this.table, indexName);
                    await executeAndRefresh(sql, handler)
                }).on<string>("execute", async sql => {
                    await executeAndRefresh(sql, handler)
                    NodeUtil.clearChildCache(this)
                    NodeUtil.clearChildCache(this.parent)
                    this.provider?.reload(this.parent)
                }).on<{ column: string; type: string; indexType: string }>("createIndex", async ({ column, type, indexType }) => {
                    const sql = this.dialect!.createIndex({ column, type, indexType, table: this.wrap(this.table) });
                    await executeAndRefresh(sql, handler)
                }).on<DesignChange[]>("saveDesign", async (changeList) => {
                    let sql = '';
                    changeList.forEach(element => {
                        switch (element.actionType) {
                            case 'addColumnSql':
                                sql = sql + this.dialect!.addColumnSql(element);
                                break;
                            case 'updateColumnSql':
                                sql = sql + this.dialect!.updateColumnSql(element);
                                break;
                            case 'execute':
                                sql = sql + element.sql;
                                break;
                            default:
                                break;
                        }
                    });
                    await executeAndRefresh(sql, handler)
                    NodeUtil.clearChildCache(this)
                    this.provider?.reload(this.parent)
                })
            })
        })

    }

    public async openInNew() {
        const pageSize = Global.getConfig<number>(ConfigKey.DEFAULT_LIMIT);
        const sql = this.dialect!.buildPageSql(this.wrap(this.schema), this.wrap(this.table), pageSize);
        // a table opens in the shared preview tab; a pinned one keeps its own
        QueryUnit.runQuery(sql, this, { preview: true });
        ConnectionManager.changeActive(this)
    }

    public async openTable() {
        const pageSize = Global.getConfig<number>(ConfigKey.DEFAULT_LIMIT);
        const sql = this.dialect!.buildPageSql(this.wrap(this.schema), this.wrap(this.table), pageSize);
        QueryUnit.runQuery(sql, this, { preview: true });
        ConnectionManager.changeActive(this)
    }

    public getToolTipe(meta: TableMeta): string {
        if (this.dbType == DatabaseType.MYSQL && meta.data_length) {
            return `AUTO_INCREMENT : ${meta.auto_increment || 'null'}
ROW_FORMAT : ${meta.row_format}
`
        }

        return ''
    }

    public insertSqlTemplate(show: boolean = true): Promise<string> {
        return new Promise((resolve) => {
            this
                .getChildren()
                .then((children: Node[]) => {
                    const childrenNames = children.map((child) => "\n    " + this.wrap((child as ColumnNode).column.name));
                    const childrenValues = children.map((child) => "\n    $" + (child as ColumnNode).column.name);
                    let sql = `insert into \n  ${this.wrap(this.table)} `;
                    sql += `(${childrenNames.toString().replace(/,/g, ", ")}\n  )\n`;
                    sql += "values\n  ";
                    sql += `(${childrenValues.toString().replace(/,/g, ", ")}\n  );`;
                    if (show) {
                        QueryUnit.showSQLTextDocument(this, sql, Template.table);
                    }
                    resolve(sql)
                });
        })
    }

    public async selectSqlTemplate() {
        const sql = `SELECT * FROM ${Util.wrap(this.table)}`;
        QueryUnit.showSQLTextDocument(this, sql, Template.table);

    }

    public deleteSqlTemplate(): void {
        this
            .getChildren()
            .then((children: Node[]) => {
                const keysNames = children.filter((child) => (child as ColumnNode).column.key).map((child) => (child as ColumnNode).column.name);

                const where = keysNames.map((name: string) => `${this.wrap(name)} = \$${name}`);

                let sql = `delete from \n  ${this.wrap(this.table)} \n`;
                sql += `where \n  ${where.toString().replace(/,/g, "\n  and")}`;
                QueryUnit.showSQLTextDocument(this, sql, Template.table);
            });
    }

    public updateSqlTemplate() {
        this
            .getChildren()
            .then((children: Node[]) => {
                const keysNames = children.filter((child) => (child as ColumnNode).column.key).map((child) => (child as ColumnNode).column.name);
                const childrenNames = children.filter((child) => !(child as ColumnNode).column.key).map((child) => (child as ColumnNode).column.name);

                const sets = childrenNames.map((name: string) => `${name} = ${name}`);
                const where = keysNames.map((name: string) => `${name} = '${name}'`);

                let sql = `update \n  ${this.wrap(this.table)} \nset \n  ${sets.toString().replace(/,/g, ",\n  ")}\n`;
                sql += `where \n  ${where.toString().replace(/,/g, "\n  and ")}`;
                QueryUnit.showSQLTextDocument(this, sql, Template.table);
            });
    }

    public async getMaxPrimary(): Promise<number> {

        const primaryKey = MockRunner.primaryKeyMap[this.uid];
        if (primaryKey != null) {
            const count = await this.execute<Record<string, unknown>[]>(`select max(${primaryKey}) max from ${this.wrap(this.table)}`);
            if (count && count[0]?.max) {
                const max = count[0].max;
                return (Number.isInteger(max) || String(max).match(/^\d+$/) ? max : 0) as number;
            }
        }

        return Promise.resolve(0)
    }

    public copyName(): void {
        Util.copyToBoard(this.table);
    }

}
