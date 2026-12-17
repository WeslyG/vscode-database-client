import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { WebviewPanel } from "vscode"
import { Console } from "./Console"
import { EventEmitter } from 'events'

export class ViewOption {
    public iconPath?:  string|vscode.Uri | { light: vscode.Uri; dark: vscode.Uri };
    public path!: string;
    public title!: string;
    public type?: string;
    public preserveFocus?:boolean;
    public splitView: boolean = false;
    /**
     * keep single page by viewType
     */
    public singlePage?: boolean;
    /**
     * receive webview send message 
     */
    public handleHtml?: (html: string, viewPanel: WebviewPanel) => string;
    public eventHandler?: (handler: Handler) => void;
}

export class Handler {

    constructor(public panel: WebviewPanel, private eventEmitter: EventEmitter) { }

    on<E = unknown>(event: string, callback: (content: E) => void): this {
        this.eventEmitter.on(event, callback)
        return this;
    }

    emit(event: string, content?: unknown) {
        this.panel.webview.postMessage({ type: event, content })
    }

}

interface ViewState {
    instance: WebviewPanel;
    creating: boolean;
    eventEmitter: EventEmitter;
    /** set from onDidDispose, so async work can tell the panel is gone */
    disposed?: boolean;
}

export class ViewManager {

    /**
     * Panel-scoped events owned by ViewManager itself. They are registered once per
     * panel and must not be dropped when a panel is reused by a new caller.
     */
    private static readonly PANEL_EVENTS: string[] = [];

    private static viewStatu: { [key: string]: ViewState } = {};

    // A modified grid owns its panel until it is saved or discarded. Reusing
    // the preview slot for another query must not replace those listeners.
    private static readonly modified = new WeakSet<WebviewPanel>();
    public static markModified(panel: WebviewPanel, dirty: boolean) {
        if (dirty) this.modified.add(panel);
        else this.modified.delete(panel);
    }

    private static webviewPath: string;
    public static initExtesnsionPath(extensionPath: string) {
        this.webviewPath = extensionPath + "/out/webview"
    }

    private static removeBusinessListeners(eventEmitter: EventEmitter) {
        for (const event of eventEmitter.eventNames()) {
            if (!this.PANEL_EVENTS.includes(event as string)) {
                eventEmitter.removeAllListeners(event)
            }
        }
    }

    public static createWebviewPanel(viewOption: ViewOption): Promise<WebviewPanel> {

        return new Promise((resolve, reject) => {

            if (typeof (viewOption.singlePage) === 'undefined') { viewOption.singlePage = true }

            if(viewOption.preserveFocus==null){
                viewOption.preserveFocus=true;
            }
            if(!viewOption.type){
                viewOption.type=viewOption.title
            }
            if (!viewOption.singlePage) {
                viewOption.type = viewOption.type + new Date().getTime()
            }
            // by here the type is always set; the local name keeps the map index typed
            const viewType: string = viewOption.type

            const viewColumn = viewOption.splitView ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
            const currentStatus = this.viewStatu[viewType]
            if (viewOption.singlePage && currentStatus && !currentStatus.disposed && !this.modified.has(currentStatus.instance)) {
                if (viewColumn==vscode.ViewColumn.Two && currentStatus.instance?.visible == false) {
                    currentStatus.instance.dispose()
                } else {
                    // reveal() throws if the panel is already gone. Fall through to
                    // creating a fresh one rather than failing the whole call: the
                    // cached entry is stale in that case, not usable.
                    let revealed = true;
                    try {
                        if(currentStatus.instance?.visible == false){
                            currentStatus.instance.reveal()
                        }
                    } catch (err) {
                        revealed = false;
                        if (this.viewStatu[viewType] === currentStatus) {
                            delete this.viewStatu[viewType]
                        }
                        currentStatus.disposed = true
                    }
                    if (revealed) {
                        // Only the previous caller's business listeners go; the
                        // panel-level ones must survive reuse.
                        this.removeBusinessListeners(currentStatus.eventEmitter)
                        if (viewOption.eventHandler) {
                            viewOption.eventHandler(new Handler(currentStatus.instance, currentStatus.eventEmitter))
                        }
                        if(currentStatus.creating){
                            // Still booting: the pending 'init' from the webview will drive
                            // the handler we just installed.
                            resolve(currentStatus.instance);
                            return;
                        }
                        currentStatus.eventEmitter.emit('init')
                        resolve(currentStatus.instance);
                        return;
                    }
                }
            }
            const webviewPanel = vscode.window.createWebviewPanel(
                viewOption.type,
                viewOption.title,
                { viewColumn, preserveFocus: viewOption.preserveFocus },
                { enableScripts: true, retainContextWhenHidden: true },
            );
            const newStatus: ViewState = { creating: true, instance: webviewPanel, eventEmitter: new EventEmitter() }
            this.viewStatu[viewType] = newStatus

            // Everything below must be wired up synchronously, before the html read.
            // The cache entry above is visible to the next caller immediately, so any
            // binding deferred to the readFile callback leaves a window in which the
            // panel is reachable but not yet disposable/subscribed:
            //  - a tab closed inside that window never cleared the cache entry, and
            //    every later open revealed the dead panel and silently did nothing
            //  - a second call inside that window installed its listeners via the
            //    reuse branch, then the readFile callback added a second copy, so one
            //    click ran every handler twice (a duplicated UPDATE, for instance)
            webviewPanel.onDidDispose(() => {
                if (this.viewStatu[viewType] === newStatus) {
                    delete this.viewStatu[viewType]
                }
                newStatus.eventEmitter.removeAllListeners()
                newStatus.disposed = true
            })
            if (viewOption.eventHandler) {
                viewOption.eventHandler(new Handler(webviewPanel, newStatus.eventEmitter))
            }
            this.wireMessages(webviewPanel, newStatus)

            const targetPath = `${this.webviewPath}/${viewOption.path}.html`;
            fs.readFile(targetPath, 'utf8', async (err, data) => {
                if (err) {
                    Console.error(err);
                    reject(err);
                    return;
                }
                // The user may have closed the tab while the html was being read.
                // Touching a disposed webview throws, and that throw would land in
                // this fs callback where the promise can no longer reject.
                if (newStatus.disposed) {
                    resolve(webviewPanel);
                    return;
                }
                try {
                    if (viewOption.iconPath) {
                        if(viewOption.iconPath instanceof Object){
                            webviewPanel.iconPath = viewOption.iconPath
                        }else{
                            webviewPanel.iconPath =vscode.Uri.file(viewOption.iconPath)
                        }
                    }
                    const contextPath = path.resolve(targetPath, "..");
                    if (viewOption.handleHtml) {
                        data = viewOption.handleHtml(data, webviewPanel)
                    }
                    webviewPanel.webview.html = this.buildPath(data, webviewPanel.webview, contextPath);
                } catch (error) {
                    Console.error(error);
                    reject(error);
                    return;
                }
                resolve(webviewPanel);
            });

        });

    }

    /**
     * Wire a panel that someone else created - a custom editor hands us one - exactly the
     * way createWebviewPanel does: the same init handshake, the same html, the same
     * disposal bookkeeping. Without this the two paths drift apart and one of them loses
     * the first message a webview sends.
     */
    private static wireMessages(panel: WebviewPanel, status: ViewState): void {
        panel.webview.onDidReceiveMessage((message) => {
            if (message.type == 'init') {
                // the first proof that the page's scripts actually ran under its policy
                Console.debug("webview: init received");
                if (status.creating) {
                    status.eventEmitter.emit(message.type, message.content)
                    status.creating = false
                }
                panel.webview.postMessage({
                    type: 'syncState',
                    content: { lang: vscode.env.language }
                })
            } else {
                status.eventEmitter.emit(message.type, message.content)
            }
        })
    }

    /**
     * The page html, with its local files pointed at the webview origin and a content security
     * policy that allows exactly those files.
     *
     * Every webview used to be created without a CSP, and VS Code said so on each one. The
     * panel list page already carried one with a nonce; the other pages now do the same: no
     * inline scripts, no eval, scripts only with the nonce of this page, styles and fonts only
     * from the webview origin (Vue injects its styles, so inline styles are allowed).
     */
    private static buildPath(data: string, webview: vscode.Webview, contextPath: string): string {
        let html = data.replace(/((src|href)=("|'))(.+?\.(css|js))\b/gi, "$1" + webview.asWebviewUri(vscode.Uri.file(`${contextPath}`)) + "/$4");
        // a page that already declares a policy keeps it: two policies intersect and the
        // stricter one wins, which is a silent way to break a page
        if (!/Content-Security-Policy/i.test(html)) {
            const nonce = Math.random().toString(36).slice(2);
            const policy = [
                "default-src 'none'",
                `img-src ${webview.cspSource} data:`,
                `style-src 'unsafe-inline' ${webview.cspSource}`,
                `font-src ${webview.cspSource} data:`,
                `script-src 'nonce-${nonce}'`,
            ].join("; ");
            html = html.replace(/<script\b(?![^>]*\bnonce=)/gi, `<script nonce="${nonce}"`);
            if (/<head>/i.test(html)) {
                html = html.replace(/<head>/i, `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`);
            } else {
                html = `<meta http-equiv="Content-Security-Policy" content="${policy}">` + html;
            }
            Console.debug(`webview: content security policy applied to ${contextPath}`);
        }
        return html;
    }

}
