import * as vscode from "vscode"
import { ViewManager, ViewOption } from "@/common/viewManager"

/**
 * The query result as a custom editor instead of a webview panel.
 *
 * Why: a webview panel is always a permanent tab - VS Code gives no way to open one as a
 * preview - so "reuse this tab until the user pins it" had to be guessed from Tab.isPinned,
 * and a pinned webview tab kept being reused anyway. A custom editor is an editor: opened
 * with preview it is replaced by the next one, and pinning it (a double-click, the same
 * gesture as everywhere in VS Code) keeps it and sends the next query to a new tab. The
 * decision is VS Code's, not ours, which is the whole point.
 */
export class ResultEditor {

    public static readonly SCHEME = "dbclient-result"
    public static readonly VIEW_TYPE = "dbclient.result"

    private static sequence = 0
    private static readonly pending = new Map<string, ViewOption>()
    private static readonly documents = new Map<string, string>()

    public static register(context: vscode.ExtensionContext): void {
        context.subscriptions.push(
            vscode.workspace.registerTextDocumentContentProvider(ResultEditor.SCHEME, {
                provideTextDocumentContent: (uri: vscode.Uri) => ResultEditor.documents.get(ResultEditor.idOf(uri)) || "",
            }),
            vscode.window.registerCustomEditorProvider(
                ResultEditor.VIEW_TYPE,
                new ResultEditorProvider(),
                { webviewOptions: { retainContextWhenHidden: true } },
            ),
        )
    }

    /**
     * Opens the result as a preview editor. A second call replaces the tab the first one
     * opened; once the user pins that tab the replacement goes to a tab of its own.
     */
    public static async open(option: ViewOption, sql: string): Promise<void> {
        const id = String(++ResultEditor.sequence)
        ResultEditor.pending.set(id, option)
        ResultEditor.documents.set(id, sql)
        const name = ResultEditor.fileNameOf(option.title)
        const uri = vscode.Uri.from({ scheme: ResultEditor.SCHEME, path: `/${name}`, query: `id=${id}` })
        await vscode.commands.executeCommand("vscode.openWith", uri, ResultEditor.VIEW_TYPE, {
            preview: true,
            preserveFocus: option.preserveFocus !== false,
            viewColumn: option.splitView ? vscode.ViewColumn.Two : vscode.ViewColumn.One,
        })
    }

    /** What the editor is called in the tab: the entity, not a number. */
    public static fileNameOf(title: string): string {
        const cleaned = String(title || "Query")
            // a table often arrives quoted: "demo"."customers" reads better as demo.customers
            .replace(/["`]/g, "")
            .split("[").join("")
            .split("]").join("")
            .replace(/[\\/:*?<>|]+/g, " ")
            .trim()
        return cleaned.length ? cleaned : "Query"
    }

    public static idOf(uri: vscode.Uri): string {
        return new URLSearchParams(uri.query).get("id") || ""
    }

    public static takePending(uri: vscode.Uri): ViewOption | undefined {
        return ResultEditor.pending.get(ResultEditor.idOf(uri))
    }

    public static forget(uri: vscode.Uri): void {
        const id = ResultEditor.idOf(uri)
        ResultEditor.pending.delete(id)
        ResultEditor.documents.delete(id)
    }
}

class ResultEditorProvider implements vscode.CustomTextEditorProvider {

    public resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
        panel.webview.options = { enableScripts: true }
        const option = ResultEditor.takePending(document.uri)
        if (!option) {
            // restored after a window reload: the rows are gone, say so instead of showing
            // an empty grid that looks like a query that returned nothing
            panel.webview.html = `<!DOCTYPE html><html><body style="font-family: var(--vscode-font-family); padding: 1rem;">
<p>The rows of this result are not kept after a reload.</p>
<p>Open the table again to run the query.</p>
</body></html>`
            return
        }
        panel.onDidDispose(() => ResultEditor.forget(document.uri))
        ViewManager.attachToPanel(panel, option)
    }
}
