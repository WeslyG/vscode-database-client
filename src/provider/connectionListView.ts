import { ProfileLifecycle } from "@/service/profileLifecycle";
import * as vscode from "vscode";
import { readFileSync } from "fs";
import { join } from "path";
import { DbTreeDataProvider } from "./treeDataProvider";
// type only: importing the node model at runtime would close a cycle through
// serviceManager and break module initialisation
import type { Node } from "@/model/interface/node";
import { isConnectionContext } from "@/common/constants";
import { TagStore } from "@/service/tag/tagStore";
import { evaluateWhen } from "@/common/whenClause";
import MENU from "@/common/connectionMenu.json";
import { Console } from "@/common/Console";
import { errorText } from "./errorText";
import { AvailabilityRegistry, messageOf } from "@/service/connect/availability";
import { ConnectionManager } from "@/service/connectionManager";
import { InfoNode } from "@/model/other/infoNode";

/** One row as the webview needs it: plain data, no TreeItem and no ThemeIcon. */
interface ListRow {
    uid: string;
    label: string;
    description?: string;
    tooltip?: string;
    contextValue?: string;
    icon?: string;
    /** a per-database svg from resources/icon, served through the webview */
    iconSrc?: string;
    tags?: { name: string; color?: string }[];
    collapsible: boolean;
    expanded: boolean;
    /** what a click on the row runs; absent means "just expand" */
    clickCommand?: string;
    disabled?: boolean;
    /** the connection this row belongs to is dead: the row is red */
    offline?: boolean;
    /** only the connection row carries the "offline" badge; its children are red without it */
    offlineBadge?: boolean;
    dbType?: string;
}

interface MenuEntry {
    command: string;
    when?: string;
    group: string;
    icon?: string | null;
}

const EXPANDED_KEY = "dbclient.list.expanded";

/**
 * Which open branches have to be fetched again.
 *
 * A refresh caused by one node - a table whose columns were reloaded, a folder that just got
 * a file - only concerns that node and what is under it. Rebuilding every branch made the
 * whole tree blink whenever something under a single table changed, so with a changed node
 * the rest is left to the panel, which keeps what it already has.
 */
export function branchesToRefresh(expanded: Iterable<string>, changed?: string): string[] {
    const all = [...expanded];
    if (!changed) {
        return all;
    }
    return all.filter((uid) => uid === changed || uid.startsWith(`${changed}/`));
}

/**
 * The connection list, drawn by a webview instead of a TreeView.
 *
 * A TreeView cannot be styled, cannot hold a search box and cannot show tags the way we
 * want, so the panel is a webview view. The node tree from DbTreeDataProvider stays the
 * source of data: rows are sent lazily, children only when a node is expanded.
 */
export class ConnectionListView implements vscode.WebviewViewProvider {

    public static readonly viewType = "dbclient.connections";

    private view?: vscode.WebviewView;
    private readonly nodes = new Map<string, Node>();
    private readonly expanded = new Set<string>();
    private readonly menu: MenuEntry[] = MENU;
    private readonly titles: Record<string, string>;

    constructor(private readonly extensionUri: vscode.Uri, private readonly context: vscode.ExtensionContext) {
        this.titles = ConnectionListView.readTitles(extensionUri.fsPath);
        // the stored value is a list of uids, but it is state on disk: anything else there
        // (an older shape, a hand edit) must not stop the panel from opening at all
        const stored = context.globalState.get<unknown>(EXPANDED_KEY, []);
        for (const uid of Array.isArray(stored) ? stored : []) {
            if (typeof uid === "string") {
                this.expanded.add(uid);
            }
        }
    }

    public resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.extensionUri, "out", "webview"),
                vscode.Uri.joinPath(this.extensionUri, "resources", "icon"),
            ],
        };
        view.webview.html = this.html(view.webview);

        view.webview.onDidReceiveMessage(async (message: { type: string; [key: string]: unknown }) => {
            try {
                await this.handle(message);
            } catch (error) {
                Console.error(`connection list: action failed: ${Console.errorCode(error)}`);
                this.post({ type: "error", message: errorText(error) });
            }
        });

        DbTreeDataProvider.onFilterChanged(() => this.pushState());

        // a connection that dies or comes back changes the colour of its rows, and nothing
        // else would ask for a repaint: the tree did not change, the socket did
        AvailabilityRegistry.onDidChange(() => this.scheduleRepaint());
        this.startDeathWatch(view);

        // the node tree is the data source: when it changes, the visible rows follow
        const provider = DbTreeDataProvider.instances[0];
        provider?.onDidChangeTreeData((element?: Node) => {
            void this.refreshRows(element);
        });
    }

    private repaintTimer: NodeJS.Timeout | undefined;
    /** The children of every open branch, kept so a colour change needs no new listing. */
    private branchNodes = new Map<string, Node[]>();
    private deathWatch: NodeJS.Timeout | undefined;
    private deadKeys = new Set<string>();
    /** One probe round at a time: the tick can take longer than the interval on a silent server. */
    private probing = false;

    /**
     * Watches the connections the panel is showing for the quiet kind of death.
     *
     * A socket that the server closed does not raise anything on our side, and the list would
     * keep a dead connection looking alive until the user tried it. A flag is not evidence
     * either - measured on a paused MongoDB, `isAlive()` said true for 15.5 s - so this asks
     * each open connection for a real answer (ConnectionManager.probe caches it for 15 s and
     * bounds it), and only a connection that is open is asked at all: a row that was never
     * opened must not turn red on its own.
     */
    private startDeathWatch(view: vscode.WebviewView): void {
        const tick = async () => {
            if (!this.view || this.view.visible === false || this.probing) {
                return;
            }
            this.probing = true;
            let changed = false;
            try {
                for (const node of this.nodes.values()) {
                    if (!isConnectionContext(node.contextValue)) {
                        continue;
                    }
                    const key = node.getConnectId();
                    let dead = this.isDead(node);
                    if (!dead) {
                        // undefined means "nothing is open", which is not death
                        const probed = await ConnectionManager.probe(key);
                        if (!ProfileLifecycle.isCurrent(node)) continue;
                        dead = probed === false;
                    }
                    const before = this.deadKeys.has(key);
                    if (dead !== before) {
                        if (dead) {
                            this.deadKeys.add(key);
                        } else {
                            this.deadKeys.delete(key);
                        }
                        changed = true;
                    }
                }
            } catch (error) {
                Console.error(`death watch: ${Console.errorCode(error)}`);
            } finally {
                this.probing = false;
            }
            if (changed) {
                // the rows, not the branches: a dead connection has nothing new to list
                void this.pushRoot();
            }
        };
        this.deathWatch = setInterval(tick, 15000);
        // a timer must not keep the extension host (or a test) alive on its own
        this.deathWatch.unref?.();
        view.onDidDispose?.(() => {
            if (this.deathWatch) {
                clearInterval(this.deathWatch);
                this.deathWatch = undefined;
            }
        });
    }

    /** Availability can change in bursts; one repaint per burst is enough. */
    private scheduleRepaint(): void {
        if (this.repaintTimer) {
            return;
        }
        this.repaintTimer = setTimeout(() => {
            this.repaintTimer = undefined;
            void this.repaintAvailability();
        }, 150);
    }

    /**
     * Redraws the rows after a connection changed state, without asking any of them for data.
     *
     * A full refresh would list every open branch again, and listing opens connections, which
     * changes the availability again: the panel reconnected in a loop. Recolouring the nodes
     * that are already on screen is enough - dead means red, and that is all that changed.
     */
    private async repaintAvailability(): Promise<void> {
        await this.pushRoot();
        for (const [uid, nodes] of this.branchNodes) {
            this.post({ type: "children", uid, rows: nodes.map((node) => this.toRow(node)) });
        }
    }

    private async handle(message: { type: string; [key: string]: unknown }): Promise<void> {
        switch (message.type) {
            case "ready":
                await this.pushState();
                await this.refreshRows();
                return;
            case "refresh":
                await this.refreshRows();
                return;
            case "expand": {
                const uid = String(message.uid);
                // nothing to remember for a node the panel does not have
                if (!this.nodes.has(uid)) {
                    return;
                }
                this.expanded.add(uid);
                await this.saveExpanded();
                // the user asked: a connection that answers here is alive again
                await this.pushChildren(uid, true);
                return;
            }
            case "collapse": {
                const uid = String(message.uid);
                this.expanded.delete(uid);
                await this.saveExpanded();
                return;
            }
            case "filter": {
                const provider = DbTreeDataProvider.instances[0];
                await provider?.applyFilter(String(message.text || ""));
                await this.pushRoot();
                return;
            }
            case "sort": {
                await DbTreeDataProvider.setSortMode(String(message.mode || "name") as never);
                await this.pushRoot();
                return;
            }
            case "menu": {
                const node = this.nodes.get(String(message.uid));
                this.post({ type: "menu", uid: message.uid, x: message.x, y: message.y, items: node ? this.menuFor(node) : [] });
                return;
            }
            case "run": {
                const uid = String(message.uid);
                const node = this.nodes.get(uid);
                if (!node) {
                    throw new Error(`unknown node ${uid}`);
                }
                await vscode.commands.executeCommand(String(message.command), node);
                // opening a connection should show what is inside it, and closing one should
                // take it away: a row that only changes its label reads as "nothing happened"
                if (message.command === "dbclient.connection.open" || message.command === "dbclient.connection.disable") {
                    await this.syncOpenState(uid, node);
                }
                return;
            }
            case "open": {
                const node = this.nodes.get(String(message.uid));
                if (!node) {
                    throw new Error(`unknown node ${message.uid}`);
                }
                const command = node.command;
                if (!command) {
                    // a group node has no action of its own: expanding is the action
                    return;
                }
                await vscode.commands.executeCommand(command.command, ...(command.arguments || []));
                return;
            }
            default:
                return;
        }
    }

    // --- data -----------------------------------------------------------------

    private provider(): DbTreeDataProvider {
        const provider = DbTreeDataProvider.instances[0];
        if (!provider) {
            throw new Error("the connection tree is not ready yet");
        }
        return provider;
    }

    public async pushRoot(): Promise<void> {
        if (!this.view) {
            return;
        }
        const roots = await this.provider().getChildren();
        for (const [uid, node] of this.nodes) {
            if (ProfileLifecycle.isCurrent(node)) continue;
            this.nodes.delete(uid);
            this.branchNodes.delete(uid);
            this.deadKeys.delete(node.getConnectId());
        }
        const rows = roots.filter(node => ProfileLifecycle.isCurrent(node)).map(node => this.toRow(node));
        this.post({ type: "rows", rows });
    }

    /**
     * Re-pushes the visible rows and every open branch.
     *
     * A branch can only be filled once its parent's rows have arrived: the webview attaches
     * children by looking the uid up in the rows it already has, so the waves go shallowest
     * first.
     *
     * When the tree reports a single changed node, only its branch is re-pushed. A refresh
     * caused by something under one table used to rebuild every open branch, which the eye
     * reads as the whole tree collapsing and coming back.
     */
    private async refreshRows(element?: Node): Promise<void> {
        await this.pushRoot();
        const changed = element ? ConnectionListView.idOf(element) : undefined;
        const uids = branchesToRefresh(this.orderedExpanded(), changed);
        // siblings in one wave, parents before children: a serial round-trip per branch made
        // a table with many columns visibly rebuild itself one level at a time
        const waves = new Map<number, string[]>();
        for (const uid of uids) {
            const depth = uid.split("/").length;
            waves.set(depth, [...(waves.get(depth) || []), uid]);
        }
        for (const depth of [...waves.keys()].sort((left, right) => left - right)) {
            await Promise.all((waves.get(depth) || []).map((uid) => this.pushChildren(uid)));
        }
    }

    /** Open branches, shallowest first, so a child is always pushed after its parent. */
    private orderedExpanded(): string[] {
        const depth = (uid: string) => uid.split("/").length;
        return [...this.expanded].sort((a, b) => depth(a) - depth(b));
    }

    /**
     * Asks a node for its children and shows them.
     *
     * `byUser` is what separates "the user just opened this branch" from "the panel is
     * repainting". Only the first may clear the red: a connection that died stays red until
     * somebody asks it again, so a background repaint cannot quietly make the list look
     * healthy again.
     */
    private async pushChildren(uid: string, byUser = false): Promise<void> {
        const node = this.nodes.get(uid);
        if (!node || !ProfileLifecycle.canExecute(node)) {
            return;
        }
        let children: Node[];
        try {
            children = await node.getChildren();
            if (!ProfileLifecycle.canExecute(node)) return;
            this.branchNodes.set(uid, children);
            // the branch answered: its connection is alive, whatever it was before
            if (byUser && isConnectionContext(node.contextValue)) {
                AvailabilityRegistry.markOnline(node.getConnectId());
            }
        } catch (error) {
            if (!ProfileLifecycle.canExecute(node)) return;
            // a branch that cannot be listed says so in its own row: a server that is down,
            // an index that was deleted, a share that lost its permission. Letting it throw
            // out of here left the branch empty and the rejection unhandled
            children = [new InfoNode(messageOf(error))];
            // and the connection turns red: something that cannot answer is dead, no matter
            // whether the failure was handled
            if (isConnectionContext(node.contextValue)) {
                // no cooldown: the colour is a statement about now, not a ban on retrying
                AvailabilityRegistry.markOffline(node.getConnectId(), error, 1, 0);
            }
        }
        for (const child of children) {
            child.parent = node;
        }
        this.post({ type: "children", uid, rows: children.map((child) => this.toRow(child)) });
    }

    private toRow(node: Node): ListRow {
        const uid = ConnectionListView.idOf(node);
        this.nodes.set(uid, node);
        const collapsible = node.collapsibleState !== vscode.TreeItemCollapsibleState.None;
        const { icon, iconSrc } = this.iconOf(node);
        return {
            uid,
            label: ConnectionListView.labelOf(node),
            description: this.describe(node),
            // a share row deep in the tree is clipped by the indentation long before its name
            // ends, so it says where it is when the pointer rests on it
            tooltip: typeof node.tooltip === "string" ? node.tooltip : this.pathOf(node),
            contextValue: node.contextValue,
            icon,
            iconSrc,
            // child nodes copy the connection's tags, but only the connection shows them
            tags: node.tags?.length && isConnectionContext(node.contextValue)
                ? TagStore.resolve(node.tags).map((tag) => ({ name: tag.name, color: tag.color }))
                : undefined,
            collapsible,
            expanded: this.expanded.has(uid),
            clickCommand: this.clickCommandOf(node),
            disabled: node.disable === true,
            // anything that is dead is red: the whole subtree of a dead connection, not just
            // its root row, because a stale share or database under a dead socket is just as
            // dead and the list must not look alive when it is not
            offline: this.isDead(node),
            offlineBadge: isConnectionContext(node.contextValue),
            dbType: node.dbType,
        };
    }

    /**
     * Whether the connection this row belongs to is dead.
     *
     * Two answers: the availability registry knows about failed attempts, and the open
     * connection itself knows whether its socket is still there. The second one catches a
     * connection that died quietly after it was opened - an idle FTP session, a server that
     * restarted - which no failed attempt has reported yet.
     */
    private isDead(node: Node): boolean {
        const key = node.getConnectId();
        if (AvailabilityRegistry.get(key).state === "offline") {
            return true;
        }
        const connection = ConnectionManager.peek(key);
        if (!connection) {
            return false;
        }
        try {
            if (this.deadKeys.has(key) && connection.isAlive()) {
                // the flag says alive; only the last real probe can contradict it, and the
                // probe is what put the key here
                return true;
            }
            return connection.dead === true || connection.isAlive() === false;
        } catch (_error) {
            // a driver that cannot answer is not evidence of death
            return false;
        }
    }

    /**
     * Most database types ship their own svg; everything else uses a codicon, which is
     * what ThemeIcon already carries.
     */
    private iconOf(node: Node): { icon?: string; iconSrc?: string } {
        const iconPath = node.iconPath as unknown;
        if (iconPath instanceof vscode.ThemeIcon) {
            return { icon: iconPath.id };
        }
        let file: string | undefined;
        if (typeof iconPath === "string") {
            file = iconPath;
        } else if (iconPath && typeof iconPath === "object") {
            const pair = iconPath as { light?: string; dark?: string };
            file = pair.dark || pair.light;
        }
        if (file && this.view) {
            return { iconSrc: this.view.webview.asWebviewUri(vscode.Uri.file(file)).toString() };
        }
        return {};
    }

    /**
     * The id of a row in the panel.
     *
     * The tree's own uid is not usable as an identity here: a group's filter row has no
     * uid at all, and columns of different tables share one (`<connection>#id`), which
     * made the panel highlight several rows at once and run commands on the wrong node.
     * The path from the connection is unique, stable across refreshes, and never empty.
     */
    private static idOf(node: Node): string {
        const labels: string[] = [];
        let current: Node | undefined = node;
        while (current) {
            labels.unshift(ConnectionListView.labelOf(current));
            current = current.parent;
        }
        return `${node.getConnectId()}#${labels.join("/")}`;
    }

    /**
     * A tree item had one line and the label usually took it, so the endpoint was only
     * visible after opening the connection. A row can afford a second column.
     */
    /**
     * A row runs the node's own command; a group has none, so clicking it unfolds.
     *
     * A database used to open a query page here, and that page opened empty - a tab with
     * nothing in it, which reads as a broken click. Unfolding is what the row is for; the
     * query page stays one context-menu entry away, and the panel has its own button.
     */
    private clickCommandOf(node: Node): string | undefined {
        return node.command?.command;
    }

    /**
     * Follows the open/closed state of a connection row after the user opened or closed it.
     *
     * The command itself only connects or disconnects; without this the row changed its
     * description and nothing else, which looks like a click that did nothing.
     */
    private async syncOpenState(uid: string, node: Node): Promise<void> {
        // a connection that failed to open must not unfold: there is nothing inside it, and an
        // open-looking dead row is worse than a closed one that says it is offline
        const failed = AvailabilityRegistry.get(node.getConnectId()).state === "offline";
        const open = !failed && ProfileLifecycle.canExecute(node);
        if (open) {
            this.expanded.add(uid);
            await this.saveExpanded();
            await this.pushChildren(uid, true);
            return;
        }
        if (this.expanded.delete(uid)) {
            await this.saveExpanded();
            this.branchNodes.delete(uid);
            this.post({ type: "children", uid, rows: [] });
        }
        await this.pushRoot();
    }

    /** Where a share item sits, in its own spelling; database nodes have no such path. */
    private pathOf(node: Node): string | undefined {
        if (isConnectionContext(node.contextValue)) {
            return undefined;
        }
        const path = (node as unknown as { folderPath?: unknown }).folderPath;
        return typeof path === "string" && path ? path : undefined;
    }

    private describe(node: Node): string | undefined {
        const label = ConnectionListView.labelOf(node);
        const dbPath = (node as unknown as { dbPath?: string }).dbPath;
        // a host may already carry its port (Elasticsearch, S3), and those connections
        // have no port of their own: appending it printed "127.0.0.1:59200:null"
        // every row of a share belongs to the same connection, and repeating its address on
        // each one takes the width a deep row needs for its own name
        const inShare = this.pathOf(node) !== undefined;
        const endpoint = inShare ? "" : (dbPath || (node.host ? (node.port ? `${node.host}:${node.port}` : node.host) : ""));
        const extra = (node.description || "").trim();
        const parts = [endpoint && endpoint !== label ? endpoint : "", extra].filter(Boolean);
        return parts.length ? parts.join(" · ") : undefined;
    }

    private static labelOf(node: Node): string {
        const label = node.label as unknown;
        if (typeof label === "string") {
            return label;
        }
        if (label && typeof label === "object" && "label" in label) {
            return `${(label as { label: string }).label}`;
        }
        return node.name || "";
    }

    private async saveExpanded(): Promise<void> {
        await this.context.globalState.update(EXPANDED_KEY, [...this.expanded]);
    }

    private async pushState(): Promise<void> {
        const provider = DbTreeDataProvider.instances[0];
        this.post({
            type: "state",
            sort: DbTreeDataProvider.sortMode(),
            filter: provider?.currentFilter || "",
            tags: TagStore.all(),
            labels: {
                filter: vscode.l10n.t("Filter connections"),
                empty: vscode.l10n.t("No connections yet"),
                noMatch: vscode.l10n.t("Nothing matches"),
                sortName: vscode.l10n.t("Name"),
                sortType: vscode.l10n.t("Type"),
                sortRecent: vscode.l10n.t("Recent"),
            },
            // The webview used to ask for the items on every right click, and that request
            // queued behind whatever the panel was loading: the menu arrived late or, if the
            // selection had moved on, not at all. The items depend only on the context value,
            // so they travel with the state and the menu opens at once.
            menus: this.menuMap(),
        });
    }

    /**
     * The menu of every context value the panel can show, keyed by context value.
     */
    private menuMap(): Record<string, ReturnType<ConnectionListView["menuFor"]>> {
        const contexts = new Set<string>();
        for (const node of this.nodes.values()) {
            if (node.contextValue) {
                contexts.add(node.contextValue);
            }
        }
        for (const entry of this.menu) {
            const match = String(entry.when || "").match(/viewItem\s*==\s*'([^']+)'/);
            if (match) {
                contexts.add(match[1]);
            }
        }
        const menus: Record<string, ReturnType<ConnectionListView["menuFor"]>> = {};
        for (const contextValue of contexts) {
            menus[contextValue] = this.menuFor({ contextValue } as Node);
        }
        return menus;
    }

    // --- menu -----------------------------------------------------------------

    private menuFor(node: Node): { command: string; title: string; group: string; icon?: string }[] {
        const context = { viewItem: node.contextValue, view: ConnectionListView.viewType };
        const seen = new Set<string>();
        const items = this.menu
            .filter((entry) => !entry.when || evaluateWhen(entry.when, context))
            .filter((entry) => {
                if (seen.has(entry.command)) {
                    return false;
                }
                seen.add(entry.command);
                return true;
            })
            .map((entry) => ({
                command: entry.command,
                title: ConnectionListView.resolveTitle(this.titles, entry.command),
                group: entry.group,
                icon: entry.icon || undefined,
            }));
        if (items.length > 0) {
            return items;
        }
        // A context the manifest says nothing about still needs a menu: an empty one is drawn
        // as a blank strip, which reads as a broken panel rather than as "nothing to do here".
        return [
            {
                command: "dbclient.refresh",
                title: ConnectionListView.resolveTitle(this.titles, "dbclient.refresh"),
                group: "0_refresh",
                icon: "refresh",
            },
        ];
    }

    /** Titles live in the nls bundles as `%command.foo%`. */
    private static readTitles(root: string): Record<string, string> {
        const language = (process.env.VSCODE_NLS_CONFIG && JSON.parse(process.env.VSCODE_NLS_CONFIG).locale) || "en";
        const candidates = [`package.nls.${language}.json`, "package.nls.json"];
        for (const candidate of candidates) {
            try {
                return JSON.parse(readFileSync(join(root, candidate), "utf-8"));
            } catch (error) {
                // try the next bundle
            }
        }
        return {};
    }

    private static resolveTitle(titles: Record<string, string>, command: string): string {
        const key = `command.${command.replace(/^dbclient\./, "")}`;
        if (titles[key]) {
            return titles[key];
        }
        // fall back to the command id, which is still readable in a menu
        return command.replace(/^dbclient\./, "").replace(/\./g, " ");
    }

    // --- plumbing -------------------------------------------------------------

    private post(message: unknown): void {
        this.view?.webview.postMessage(message);
    }

    private html(webview: vscode.Webview): string {
        const script = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "out", "webview", "js", "list.js"));
        const nonce = Math.random().toString(36).slice(2);
        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src 'unsafe-inline' ${webview.cspSource}; font-src ${webview.cspSource} data:; script-src 'nonce-${nonce}';">
<style>
  html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; }
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size, 13px); color: var(--vscode-foreground); }
  #app { height: 100%; }
</style>
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
    }
}
