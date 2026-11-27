import * as vscode from 'vscode';
import { DocumentFinder } from './documentFinder';
import { ElasticMatches } from './ElasticMatches'

export class ElasticCodeLensProvider implements vscode.CodeLensProvider {
    public constructor(context: vscode.ExtensionContext) {
    }

    public provideCodeLenses(document: vscode.TextDocument, _token: vscode.CancellationToken) {

        var esMatches = new ElasticMatches(vscode.window.activeTextEditor)

        const ret: vscode.CodeLens[] = [];

        esMatches.Matches.forEach(em => {
            if (em.Error.Text == null) {
                ret.push(new vscode.CodeLens(em.Method.Range, {
                    title: vscode.l10n.t("▶ Run Query"),
                    command: "dbclient.elastic.execute",
                    arguments: [em,false]
                }))
                ret.push(new vscode.CodeLens(em.Method.Range, {
                    title: vscode.l10n.t("▶ Run Query And Parse"),
                    command: "dbclient.elastic.execute",
                    arguments: [em,true]
                }))
                if(DocumentFinder.find(em.Path.Text)){
                    ret.push(new vscode.CodeLens(em.Method.Range, {
                        title: vscode.l10n.t("📃 Api Document"),
                        command: "dbclient.elastic.document",
                        arguments: [em]
                    }))
                }
                if (em.HasBody) {
                    var command = {
                        title: vscode.l10n.t("⚡Auto indent"),
                        command: "dbclient.elastic.lint",
                        arguments: [em]
                    }
                    ret.push(new vscode.CodeLens(em.Method.Range, command))
                }
            }
            else {
                if (em.Error.Text != null) {
                    ret.push(new vscode.CodeLens(em.Method.Range, {
                        title: vscode.l10n.t("⚠️Invalid Json"),
                        command: ""
                    }))
                }
            }
        });
        return ret;
    }
}