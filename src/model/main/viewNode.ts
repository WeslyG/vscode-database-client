import sqlFormatter from "@/service/format/sqlFormatter";
import * as vscode from "vscode";
import { DatabaseType, ModelType } from "../../common/constants";
import { Util } from "../../common/util";
import { DbTreeDataProvider } from "../../provider/treeDataProvider";
import { QueryUnit } from "../../service/queryUnit";
import { TableNode } from "./tableNode";

export class ViewNode extends TableNode {

    public contextValue: string = ModelType.VIEW;

    public async showSource(open = true) {
        if (this.dbType == DatabaseType.CASSANDRA) {
            // CQL does not keep the view definition as a statement; the metadata
            // from system_schema is the closest thing to a source.
            const details = await this.execute<Record<string, unknown>[]>(this.dialect.showViewSource(this.schema, this.table));
            const metadata = JSON.stringify(details[0] || {}, null, 2);
            if (open) {
                QueryUnit.showSQLTextDocument(this, metadata);
            }
            return metadata;
        }
        const sourceResule = await this.execute<any[]>(this.dialect.showViewSource(this.schema, this.table))
        const sql = `DROP VIEW ${this.table};${sourceResule[0]['Create View']}`
        if(open){
            QueryUnit.showSQLTextDocument(this, sqlFormatter.format(sql));
        }
        return null;
    }

    public drop() {

        Util.confirm(vscode.l10n.t(`Are you sure you want to drop view {0} ? `, this.table), async () => {
            this.execute(`DROP view ${this.wrap(this.table)}`).then(() => {
                this.parent.setChildCache(null)
                DbTreeDataProvider.refresh(this.parent);
                vscode.window.showInformationMessage(vscode.l10n.t(`Drop view {0} success!`, this.table));
            });
        })

    }

}