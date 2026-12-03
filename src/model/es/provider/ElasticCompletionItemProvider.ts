import * as vscode from 'vscode';
import { ElasticMatch } from './ElasticMatch';
import { ElasticMatches } from './ElasticMatches';
import { Console } from "@/common/Console";
import { Router, buildRestSpecRouter, findPathNode, suggestionsOf } from './restRouter';

export class ElasticCompletionItemProvider implements vscode.CompletionItemProvider {

    private readonly restSpec: Record<string, Router>;

    constructor() {
        this.restSpec = buildRestSpecRouter(require('./rest-spec').default);
    }

    provideCompletionItems(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): vscode.ProviderResult<vscode.CompletionItem[] | vscode.CompletionList> {
        const editor = vscode.window.activeTextEditor
        let esMatch = new ElasticMatches(editor).Selection
        if (!esMatch)
            return [];
        let apiVersion = '6.0.0'
        let restSpec = this.restSpec[apiVersion];
        if (!restSpec)
            return [];

        if (this.isPathCompletion(esMatch, position))
            return this.providePathCompletionItem(esMatch, restSpec);
        else if (this.isPathParamCompletion(esMatch, position))
            return this.providePathParamCompletionItem(esMatch, restSpec);

        Console.debug(`no completion for ${esMatch.Body.Text}`);
        return [];
    }

    private async providePathParamCompletionItem(esMatch: ElasticMatch, restSpec: Router): Promise<vscode.CompletionItem[] | vscode.CompletionList> {
        const match = restSpec.match(`${esMatch.Method.Text}${esMatch.Path.Text.split('?')[0]}`);
        const params = match?.node.spec?.url.params;
        if (!params)
            return [];
        return Object.keys(params).map(param => new vscode.CompletionItem(param));
    }

    private async providePathCompletionItem(esMatch: ElasticMatch, restSpec: Router): Promise<vscode.CompletionItem[] | vscode.CompletionList> {
        const parts = esMatch.Path.Text.split('/').filter(part => part.length);
        const { node } = findPathNode(restSpec, esMatch.Method.Text, parts);
        if (!node) {
            return [];
        }
        const suggestion = suggestionsOf(node);
        let result: { label: string }[] = [];

        if (suggestion.variable === 'index') {
            result = result.concat((await this.listIndices()).map(index => ({
                label: index
            })));
            result = result.concat((await this.listAliases()).map(index => ({
                label: index
            })));
        } else if (suggestion.variable === 'name' && node.string === '_alias') {
            // GET /_alias/ wants the aliases; the node itself says which segment this is
            result = result.concat((await this.listAliases()).map(index => ({
                label: index
            })));
        } else if (suggestion.variable === 'repository') {
            result = result.concat((await this.listRepositories()).map(repository => ({
                label: repository
            })));
        } else if (suggestion.variable) {
            result.push({ label: `<${suggestion.variable}>` });
        }

        result = result.concat(suggestion.labels.map(label => ({ label })));

        return result.filter(part => part.label.length)
            .map(part => new vscode.CompletionItem(part.label));
    }

    private isPathCompletion(esMatch: ElasticMatch, position: vscode.Position): boolean {
        return esMatch.Method.Range.start.line === position.line &&
            esMatch.Path.Text[esMatch.Path.Text.length - 1] === '/';
    }

    private isPathParamCompletion(esMatch: ElasticMatch, position: vscode.Position): boolean {
        return esMatch.Method.Range.start.line === position.line &&
            (esMatch.Path.Text[esMatch.Path.Text.length - 1] === '?' ||
                esMatch.Path.Text[esMatch.Path.Text.length - 1] === '&');
    }

    private async listIndices(): Promise<string[]> {
        return []
    }
    private async listAliases(): Promise<string[]> {
        // /_cat/aliases
        return []
    }

    private async listRepositories(): Promise<string[]> {
        // /_snapshot
        return []
    }

}
