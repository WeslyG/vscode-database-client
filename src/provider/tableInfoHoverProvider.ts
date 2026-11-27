import { TableNode } from "@/model/main/tableNode";
import { ConnectionManager } from "@/service/connectionManager";
import * as vscode from "vscode";
import { HoverProvider } from "vscode";

/** One row of the dialect's "show create table" result. */
interface TableSourceRow {
    "Create Table": string;
}

export class TableInfoHoverProvider implements HoverProvider {

    public async provideHover(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.Hover | null> {

        const tableName = document.getText(document.getWordRangeAtPosition(position));
        const tableNode = ConnectionManager.tryGetConnection()?.getByRegion(tableName) as TableNode

        const sourceCode = await tableNode?.execute<TableSourceRow[]>(tableNode.dialect!.showTableSource(tableNode.schema, tableNode.table))
        if (sourceCode) {
            const args = [{ sql: `SELECT * FROM ${tableNode.table}` }];
            const runCommandUri = vscode.Uri.parse(`command:dbclient.runQuery?${encodeURIComponent(JSON.stringify(args))}`);
            const markdownStr = new vscode.MarkdownString(`[Query Table](${runCommandUri})`);
            markdownStr.isTrusted = true;
            markdownStr.appendCodeblock(sourceCode[0]['Create Table'], "sql");
            return new vscode.Hover(markdownStr);
        }

        const selections = vscode.window.activeTextEditor?.selections || []
        for (const selection of selections) {
            if (selection.contains(position)) {
                const args = [{ sql: document.getText(selection) }];
                const runCommandUri = vscode.Uri.parse(`command:dbclient.runQuery?${encodeURIComponent(JSON.stringify(args))}`);
                const contents = new vscode.MarkdownString(`[Run Selected SQL](${runCommandUri})`);
                contents.isTrusted = true;
                const hover = new vscode.Hover(contents);
                return hover;
            }
        }

        return null;
    }

}
