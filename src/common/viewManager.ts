import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { WebviewPanel } from "vscode"
import { Console } from "./Console"
import { EventEmitter } from 'events'

class ViewOption {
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
    public eventHandler?: (handler: Hanlder) => void;
}

export class Hanlder {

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

    private static webviewPath: string;
    public static initExtesnsionPath(extensionPath: string) {
        this.webviewPath = extensionPath + "/out/webview"
    }

    /** True when the tab holding this panel is pinned, or the panel stopped being a preview. */
    public static isPermanent(type: string): boolean {
        const groups = vscode.window.tabGroups?.all || [];
        const tabs: Array<{ input?: unknown; isPinned?: boolean }> = [];
        for (const group of groups) {
            tabs.push(...group.tabs as unknown as Array<{ input?: unknown; isPinned?: boolean }>);
        }
        return ViewManager.isPinnedTab(tabs, type);
    }

    /**
     * True when a tab of this webview type is pinned.
     *
     * Double-clicking a tab pins it in VS Code, and that applies to webview tabs too, so
     * the pin is the user's way of saying "keep this one": the next query then opens a tab
     * of its own instead of replacing the contents. A tab that is not pinned leaves the
     * type as the reusable slot.
     */
    public static isPinnedTab(tabs: Array<{ input?: unknown; isPinned?: boolean }>, type: string): boolean {
        for (const tab of tabs) {
            const input = tab.input as { viewType?: string } | undefined;
            if (input?.viewType === type) {
                return tab.isPinned === true;
            }
        }
        return false;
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
            if (viewOption.singlePage && currentStatus && !currentStatus.disposed) {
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
                            viewOption.eventHandler(new Hanlder(currentStatus.instance, currentStatus.eventEmitter))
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
                viewOption.eventHandler(new Hanlder(webviewPanel, newStatus.eventEmitter))
            }
            webviewPanel.webview.onDidReceiveMessage((message) => {
                if (message.type == 'init') {
                    if (newStatus.creating) {
                        newStatus.eventEmitter.emit(message.type, message.content)
                        newStatus.creating = false
                    }

                    webviewPanel.webview.postMessage({ type: 'syncState',
                        content: {
                            lang : vscode.env.language
                        }
                    })
                } else {
                    newStatus.eventEmitter.emit(message.type, message.content)
                }
            })

            const targetPath = `${this.webviewPath}/${viewOption.path}.html`;
            fs.readFile(targetPath, 'utf8', async (err, data) => {
                if (err) {
                    Console.log(err);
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
                    Console.log(error);
                    reject(error);
                    return;
                }
                resolve(webviewPanel);
            });

        });

    }

    private static buildPath(data: string, webview: vscode.Webview, contextPath: string): string {
        return data.replace(/((src|href)=("|'))(.+?\.(css|js))\b/gi, "$1" + webview.asWebviewUri(vscode.Uri.file(`${contextPath}`)) + "/$4");
    }

}
