import * as vscode from "vscode";
import { ModelType } from "../../common/constants";
import { Util } from "../../common/util";
import { DbTreeDataProvider } from "../../provider/treeDataProvider";
import { QueryUnit } from "../../service/queryUnit";
import { Node } from "../interface/node";
import { NodeUtil } from "../nodeUtil";


export class ProcedureNode extends Node {

    public contextValue: string = ModelType.PROCEDURE;
    public iconPath =new vscode.ThemeIcon("gear")
    constructor(readonly name: string, readonly parent: Node) {
        super(name)
        this.init(parent)
        this.command = {
            command: "dbclient.show.procedure",
            title: vscode.l10n.t("Show Procedure Create Source"),
            arguments: [this, true]
        }
    }

    public async showSource() {
        this.execute<Record<string, string>[]>(this.dialect!.showProcedureSource(this.schema, this.name))
            .then((procedDtails) => {
                const procedDtail = procedDtails[0];
                const source = procedDtail?.['Create Procedure'] || procedDtail?.CREATE_SQL;
                if (!source) {
                    vscode.window.showErrorMessage(vscode.l10n.t("Routine source is empty."));
                    return;
                }
                QueryUnit.showSQLTextDocument(this, `DROP PROCEDURE IF EXISTS ${this.name};\n${source}`);
            });
    }

    public async getChildren(isRresh: boolean = false): Promise<Node[]> {
        return [];
    }


    public drop() {

        Util.confirm(vscode.l10n.t(`Are you sure you want to drop procedure {0} ? `, this.name), async () => {
            this.execute(`DROP procedure ${this.wrap(this.name)}`).then(() => {
                NodeUtil.clearChildCache(this.parent)
                DbTreeDataProvider.refresh(this.parent)
                vscode.window.showInformationMessage(`Drop procedure ${this.name} success!`)
            })
        })

    }

}
