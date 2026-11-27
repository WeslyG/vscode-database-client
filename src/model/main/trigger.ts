import * as vscode from "vscode";
import { DatabaseType, ModelType } from "../../common/constants";
import { Util } from "../../common/util";
import { DbTreeDataProvider } from "../../provider/treeDataProvider";
import { QueryUnit } from "../../service/queryUnit";
import { Node } from "../interface/node";
import { NodeUtil } from "../nodeUtil";

export class TriggerNode extends Node {

    public contextValue: string = ModelType.TRIGGER;
    public iconPath = new vscode.ThemeIcon("zap");
    constructor(readonly name: string, readonly parent: Node) {
        super(name)
        this.init(parent)
        this.command = {
            command: "dbclient.show.trigger",
            title: vscode.l10n.t("Show Trigger Create Source"),
            arguments: [this, true]
        }
    }

    public async showSource() {
        this.execute<Record<string, string>[]>(this.dialect!.showTriggerSource(this.schema, this.name))
            .then((procedDtails) => {
                const procedDtail = procedDtails[0];
                const source = procedDtail?.['SQL Original Statement'] || procedDtail?.CREATE_SQL;
                if (!source) {
                    vscode.window.showErrorMessage(vscode.l10n.t("Routine source is empty."));
                    return;
                }
                QueryUnit.showSQLTextDocument(this, `${this.dialect!.dropTriggerTemplate(this.wrap(this.name))};\n${source}`);
            });
    }

    public async getChildren(isRresh: boolean = false): Promise<Node[]> {
        return [];
    }


    public drop() {
        if (this.dbType == DatabaseType.PG) {
            vscode.window.showErrorMessage(vscode.l10n.t("This extension not support drop postgresql trigger."))
            return;
        }
        Util.confirm(vscode.l10n.t(`Are you sure you want to drop trigger {0} ?`, this.name), async () => {
            this.execute(this.dialect!.dropTriggerTemplate(this.wrap(this.name))).then(() => {
                NodeUtil.clearChildCache(this.parent)
                DbTreeDataProvider.refresh(this.parent)
                vscode.window.showInformationMessage(`Drop trigger ${this.name} success!`)
            })
        })

    }

}
