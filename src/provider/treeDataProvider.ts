import { ProfileLifecycle } from "@/service/profileLifecycle";
import { Console } from "@/common/Console"
import { Progress } from "@/common/progress"
import { GlobalState } from "@/common/state"
import { CatalogNode } from "@/model/database/catalogNode"
import { InfoNode } from "@/model/other/infoNode"
import { CacheKey, DatabaseType, isFileTreeContext } from "../common/constants"

import { UserGroup } from "../model/database/userGroup"
import { CommandKey, CredentialIntent, Node, ProfileRevision } from "../model/interface/node"
import { ConnectionNode } from "../model/database/connectionNode"
import { createTreeNode } from "./nodeFactory"
import { EsConnectionNode } from "../model/es/model/esConnectionNode"
import type { SortMode } from "./sortMode"
import { aliasesOf } from "../common/databaseAliases"
import { DatabaseCache } from "../service/common/databaseCache"
import { ConnectionManager } from "../service/connectionManager"

import * as vscode from "vscode";

import { SshSessions } from "@/service/ssh/sshSession"
import { ForwardService } from "@/service/ssh/forward/forwardService"
import { SecretStore } from "@/service/secretStore"
import { TagStore } from "@/service/tag/tagStore"
import { errorText } from "./errorText"
import { AvailabilityRegistry, AvailabilitySnapshot } from "@/service/connect/availability"
import { Global } from "@/common/global"
export class DbTreeDataProvider implements vscode.TreeDataProvider<Node> {

    public _onDidChangeTreeData: vscode.EventEmitter<Node> = new vscode.EventEmitter<Node>();
    public readonly onDidChangeTreeData: vscode.Event<Node> = this._onDidChangeTreeData.event;
    public static instances: DbTreeDataProvider[] = []

    /** Connection items by the key the availability registry uses. */
    private static nodesByConnectId = new Map<string, Node>();
    private static availabilityWired = false;

    public static forgetProfile(profileKey: string): void {
        ForwardService.closeFor({ key: profileKey });
        for (const [row, node] of this.nodesByConnectId) {
            if (node.key === profileKey) {
                this.nodesByConnectId.delete(row);
                AvailabilityRegistry.clear(row);
            }
        }
    }

    constructor(protected context: vscode.ExtensionContext, public connectionKey: string) {
        DbTreeDataProvider.instances.push(this)
        DbTreeDataProvider.wireAvailability()
    }

    /**
     * One listener for the whole tree: when a connection changes state, redraw that item
     * only. Redrawing the tree on every transition would collapse what the user has open,
     * and a hundred failing connections would redraw it a hundred times.
     */
    private static wireAvailability(): void {
        if (this.availabilityWired) {
            return;
        }
        this.availabilityWired = true;
        // Only a change the eye should notice redraws the item. A normal connect goes
        // connecting -> online, and redrawing for that made the list rebuild a branch in
        // the middle of expanding it, which looked like the tree collapsing on its own.
        const lastState = new Map<string, string>();
        AvailabilityRegistry.onDidChange((key: string, snapshot: AvailabilitySnapshot) => {
            const node = this.nodesByConnectId.get(key);
            const previous = lastState.get(key);
            lastState.set(key, snapshot.state);
            if (!node) {
                return;
            }
            const worthRedrawing = snapshot.state === "offline" || (snapshot.state === "online" && previous === "offline");
            if (!worthRedrawing) {
                return;
            }
            node.applyAvailability(snapshot);
            this.refresh(node);
            // the status bar follows the connection that is active; a file tree has no active
            // editor, so a dead share is announced there on its own and taken away when it is
            // back
            const active = ConnectionManager.activeNode;
            const fileTree = isFileTreeContext(node.contextValue);
            if (active && active.getConnectId() === key) {
                Global.updateStatusBarItems(active);
            } else if (fileTree && snapshot.state === "offline") {
                Global.showDeadFileTree(node);
            } else if (fileTree && snapshot.state === "online") {
                Global.hideStatusBar();
            }
        });
    }

    public getTreeItem(element: Node): Promise<vscode.TreeItem> | vscode.TreeItem {
        return element;
    }

    public getParent(element?: Node) {
        return element?.parent;
    }

    public async getChildren(element?: Node): Promise<Node[]> {
        return new Promise((res, rej) => {
            void (async () => {
                if (!element) {
                    // every connection is stored locally, so the tree starts with the
                    // connection list itself - no intermediate "Local" group
                    const nodes = await this.getConnectionNodes();
                    const visible = this.filter ? nodes.filter((node) => this.matches(node)) : nodes;
                    if (this.filter && !visible.length) {
                        res([new InfoNode(`Nothing matches "${this.filter}".`)]);
                        return;
                    }
                    Console.debug(`connections: ${visible.length}/${nodes.length} shown, sort=${DbTreeDataProvider.sortMode()}`);
                    res(this.sortNodes(visible));
                    return;
                }
                // The hint has to name the branch: "Connect time out!" alone told the user
                // nothing about which host or which list stopped answering, and nothing reached
                // the log either.
                const label = String((element as unknown as { label?: string }).label ?? "");
                const timeoutMs = element.connectTimeout || 5000;
                const load = Promise.resolve(element.getChildren());
                // the losing side of the race below must not surface as an unhandled rejection
                load.catch(() => undefined);
                let hint: NodeJS.Timeout | undefined;
                const tooSlow = new Promise<never>((_, reject) => {
                    hint = setTimeout(() => {
                        Console.info(`tree: ${label || "a branch"} did not answer within ${timeoutMs} ms`);
                        reject(new Error(`${label || "The branch"} did not answer within ${Math.round(timeoutMs / 1000)} s. It is still loading; the list appears when the answer arrives.`));
                    }, timeoutMs);
                });
                try {
                    // a branch that takes a while says what it is loading; the notification ends
                    // at the same hint as the tree, so it cannot outlive the wait
                    const children = await Progress.run(
                        vscode.l10n.t("Loading {0}…", label || "the branch"),
                        () => Promise.race([load, tooSlow]),
                        { delayMs: 1200 },
                    );
                    for (const child of children) {
                        child.parent = element;
                    }
                    res(children);
                } catch (error) {
                    Console.error(`tree: ${label || "a branch"} failed: ${error instanceof Error ? error.message : String(error)}`);
                    // InfoNode unwraps an Error into its message; its constructor only declares string
                    res([new InfoNode(error as string)])
                    // the slow answer is not thrown away: the branch refreshes when it arrives
                    load.then(() => this.reload(element)).catch(() => undefined);
                } finally {
                    if (hint) {
                        clearTimeout(hint);
                    }
                }
            })().catch((error) => rej(error));
        })
    }

    public async openConnection(connectionNode: ConnectionNode) {
        if (!ProfileLifecycle.isCurrent(connectionNode)) return;
        Console.info('Opening connection')
        if (connectionNode.dbType == DatabaseType.SSH) {
            try {
                const ssh = connectionNode.ssh;
                if (!ssh) {
                    throw new Error(vscode.l10n.t("SSH configuration is missing."));
                }
                ssh.key = connectionNode.key;
                await SshSessions.getSession(ssh);
            } catch (error) {
                if (!ProfileLifecycle.isCurrent(connectionNode)) return;
                connectionNode.disable = true;
                Console.reportError(error, vscode.l10n.t("Cannot connect to {0}", String(connectionNode.label || connectionNode.host || "")));
                return;
            }
        }
        if (!ProfileLifecycle.isCurrent(connectionNode)) return;
        connectionNode.disable = false;
        if (isFileTreeContext(connectionNode.contextValue)) {
            // A share is not a database: ConnectionManager has nothing to build for it (for SSH
            // it throws outright, which is why opening an SSH host ended in "cannot connect"
            // and a red row even though the session was fine). Opening it means building the
            // file tree client, so the listing is the check.
            const key = connectionNode.getConnectId();
            const name = String(connectionNode.label || connectionNode.host || "");
            try {
                await Progress.run(
                    vscode.l10n.t("Connecting to {0}…", name),
                    (report) => {
                        report.report(vscode.l10n.t("logging in and reading the root folder"));
                        return (connectionNode as unknown as { getChildren(): Promise<Node[]> }).getChildren();
                    },
                    { delayMs: 200 },
                );
                if (!ProfileLifecycle.canExecute(connectionNode)) return;
                AvailabilityRegistry.markOnline(key);
            } catch (error) {
                if (!ProfileLifecycle.isCurrent(connectionNode)) return;
                AvailabilityRegistry.markOffline(key, error, 1, 0);
                Console.reportError(error, vscode.l10n.t("Cannot connect to {0}", name));
                return;
            }
            await connectionNode.indent({ command: CommandKey.update, intent: "preserve", toggle: true });
            return;
        }
        const name = String(connectionNode.label || connectionNode.host || "");
        try {
            // the click is what may retry: a forced attempt gets its bounded tries, and the
            // reason is shown here rather than in the tree, which only draws the state
            await Progress.run(
                vscode.l10n.t("Connecting to {0}…", name),
                (report) => {
                    report.report(vscode.l10n.t("opening {0}", String(connectionNode.dbType || "")));
                    return ConnectionManager.getConnection(connectionNode, { force: true });
                },
                { delayMs: 200 },
            );
        } catch (error) {
            Console.reportError(error, vscode.l10n.t("Cannot connect to {0}", name));
            return;
        }
        if (ProfileLifecycle.canExecute(connectionNode)) await connectionNode.indent({ command: CommandKey.update, intent: "preserve", toggle: true })
    }

    public async disableConnection(connectionNode: ConnectionNode) {
        Console.info('Closing connection')
        if (!ProfileLifecycle.isCurrent(connectionNode)) throw GlobalState.staleProfile();
        if (connectionNode.dbType === DatabaseType.SSH && connectionNode.ssh) {
            // Stop forwarding immediately, including while persistence is queued.
            SshSessions.close(connectionNode.ssh);
            ForwardService.closeFor(connectionNode.ssh);
        }
        if (!connectionNode.connectionKey) {
            // A transient connection has no persisted record to disable.
            ConnectionManager.closeProfile(connectionNode.key);
            connectionNode.disable = true;
            return;
        }
        const previous = connectionNode.disable;
        connectionNode.disable = true;
        try {
            await connectionNode.indent({ command: CommandKey.update, intent: "preserve", toggle: true });
        } catch (error) {
            connectionNode.disable = previous;
            throw error;
        }
    }

    public async addConnection(node: Node, intent?: CredentialIntent, revision?: ProfileRevision, current?: () => boolean) {
        const connectionKey = this.getKeyByNode(node);
        const command = node.connectionKey ? CommandKey.update : CommandKey.add;
        node.context = this.context.globalState;
        await node.indent({ command, connectionKey, intent, revision, current });
        node.connectionKey = connectionKey;
    }

    private getKeyByNode(connectionNode: Node): string {
        // every database type is stored in the same place now
        return CacheKey.DATBASE_CONECTIONS;
    }

    public static async detachTag(id: string): Promise<void> {
        const key = CacheKey.DATBASE_CONECTIONS;
        await GlobalState.withProfiles(async () => {
            const connections = GlobalState.get<Record<string, Node>>(key, {});
            const updated = { ...connections };
            let changed = false;
            for (const [profile, connection] of Object.entries(connections)) {
                const tags = connection?.tags;
                if (!Array.isArray(tags) || !tags.includes(id)) continue;
                Node.requireProtected(connection);
                const next = { ...connection, tags: tags.filter(candidate => candidate !== id) } as Node;
                updated[profile] = await Node.serializeConnection(next, "preserve") as unknown as Node;
                changed = true;
            }
            if (changed) await GlobalState.saveProfiles(key, connections, updated);
        });
    }

    /** Order of the connection list: by name, by database type or by last use. */
    public static readonly SORT_MODES = ["name", "type", "recent"] as const;

    public static sortMode(): SortMode {
        const stored = GlobalState.get<string>("dbclient.sort", "name");
        return (DbTreeDataProvider.SORT_MODES as readonly string[]).includes(stored) ? stored as SortMode : "name";
    }

    public static async setSortMode(mode: SortMode): Promise<void> {
        await GlobalState.update("dbclient.sort", mode);
        for (const provider of DbTreeDataProvider.instances) {
            provider.reload();
        }
    }

    private sortNodes(nodes: Node[]): Node[] {
        const byName = (a: Node, b: Node) => String(a.label || "").localeCompare(String(b.label || ""), undefined, { numeric: true, sensitivity: "base" });
        const mode = DbTreeDataProvider.sortMode();
        if (mode == "type") {
            return [...nodes].sort((a, b) => {
                const byType = String(a.dbType || "").localeCompare(String(b.dbType || ""), undefined, { sensitivity: "base" });
                return byType != 0 ? byType : byName(a, b);
            });
        }
        if (mode == "recent") {
            return [...nodes].sort((a, b) => {
                const left = a.lastUsedAt || 0;
                const right = b.lastUsedAt || 0;
                return right != left ? right - left : byName(a, b);
            });
        }
        return [...nodes].sort(byName);
    }


    /**
     * Records that a connection was just used, which the "recent" sort orders by.
     * Written at most once a minute per connection so a query loop cannot turn into
     * a stream of state writes.
     */
    public static async markUsed(node?: Node): Promise<void> {
        if (!node || !node.key || !node.connectionKey) return;
        const now = Date.now();
        if (node.lastUsedAt && now - node.lastUsedAt < 60000) return;
        const { connectionKey, key } = node;
        try {
            await GlobalState.withProfiles(async () => {
                const connections = GlobalState.get<Record<string, Node>>(connectionKey, {});
                const stored = connections[key];
                if (!stored || !ProfileLifecycle.isCurrent(node) || (stored.lastUsedAt && now - stored.lastUsedAt < 60000)) return;
                Node.requireProtected(stored);
                const record = await Node.serializeConnection({ ...stored, lastUsedAt: now } as Node, "preserve");
                await GlobalState.saveProfiles(connectionKey, connections, { ...connections, [key]: record });
                node.lastUsedAt = now;
            });
        } catch (error) {
            Console.error(`failed to record connection use: ${errorText(error)}`);
        }
    }

    /** Text the connection list is filtered by; empty means everything shows. */
    private filter = "";

    public get currentFilter(): string {
        return this.filter;
    }

    /**
     * Filters the top level by connection name, host or tag name. Only the connection
     * list is filtered: expanding a match still shows its databases and tables.
     */
    public async applyFilter(text: string): Promise<void> {
        this.filter = (text || "").trim();
        this.reload();
    }

    private static filterListeners: Array<(text: string) => void> = [];

    /** Notified whenever the filter text changes, so the filter box can stay in sync. */
    public static onFilterChanged(listener: (text: string) => void): void {
        DbTreeDataProvider.filterListeners.push(listener);
    }

    /** Applies a filter to every live connection tree. */
    public static async setFilter(text: string): Promise<void> {
        const value = (text || "").trim();
        for (const instance of DbTreeDataProvider.instances) {
            await instance.applyFilter(value);
        }
        for (const listener of DbTreeDataProvider.filterListeners) {
            listener(value);
        }
    }

    private matches(node: Node): boolean {
        const needle = this.filter.toLowerCase();
        const tagNames = TagStore.resolve(node.tags).map((tag) => tag.name).join(" ");
        // a Redis connection also answers to KeyDB, Dragonfly and Valkey
        const typeNames = [node.dbType, ...aliasesOf(node.dbType)].join(" ");
        return [node.label, node.name, node.host, node.port, node.dbPath, tagNames, typeNames]
            .filter((value) => typeof value === "string")
            .some((value) => (value as string).toLowerCase().includes(needle));
    }

    public reload(element?: Node) {
        this._onDidChangeTreeData.fire(element!);
    }

    /**
     * refresh treeview context
     */
    public static refresh(element?: Node): void {
        for (const instance of this.instances) {
            instance._onDidChangeTreeData.fire(element!);
        }
    }

    public static getInstnace() {
        return this.instances;
    }

    private static readonly unreadable = new WeakSet<Node>();

    public static credentialsUnavailable(node: Node): boolean {
        return this.unreadable.has(node);
    }

    public async getConnectionNodes(): Promise<Node[]> {
        const connetKey = this.connectionKey;
        const connections = GlobalState.get<{ [key: string]: Node }>(connetKey, {});
        const supported = Object.values(DatabaseType) as string[];
        const nodes: Node[] = Object.keys(connections)
            .map(key => this.getNode(connections[key], key, connetKey))
            // a connection saved by a build that shipped a type this one no longer has
            // would be opened with the MySQL fallback against whatever host it points at
            .filter((node) => {
                if (node.dbType && supported.includes(node.dbType)) {
                    return true;
                }
                Console.info(`connection ${node.key} skipped: ${node.dbType} is no longer supported`);
                return false;
            });
        // the memento holds no credentials any more: they come back from the keychain
        await Promise.all(nodes.map(async (node) => {
            try {
                const secret = await SecretStore.load(node.key);
                if (secret) {
                    // A failed 3.x write could leave a newer plaintext value and
                    // an older keychain entry. Keep the saved value visible for review.
                    const plaintext = SecretStore.extract(node);
                    SecretStore.apply(node, secret);
                    SecretStore.apply(node, plaintext);
                }
            } catch (error) {
                DbTreeDataProvider.unreadable.add(node);
                Console.error(error);
            }
        }));
        const current = nodes.filter(node => ProfileLifecycle.isCurrent(node));
        for (const node of current) {
            DbTreeDataProvider.nodesByConnectId.set(node.getConnectId(), node);
            if (node instanceof EsConnectionNode && !DbTreeDataProvider.credentialsUnavailable(node)) node.loadVersion();
        }
        return current;
    }


    private getNode(connectInfo: Node, key: string, connectionKey: string) {
        // Never hydrate the memento's own object, including nested SSH options.
        connectInfo = { ...structuredClone(connectInfo), key, dbType: connectInfo.dbType || DatabaseType.MYSQL } as Node;
        // which class a saved connection becomes lives in nodeFactory, so this stays put
        // whatever types are added or removed
        const node = createTreeNode(key, connectInfo);
        Node.track(node, connectInfo);
        node.connectionKey = connectionKey;
        node.provider = this
        node.context = this.context.globalState
        // tags travel to the webview as data and are drawn as chips there
        return node;
    }

    public async activeDb() {

        const node = ConnectionManager.getByActiveFile()
        if (node) {
            vscode.window.showErrorMessage(vscode.l10n.t("A query file cannot change the active database."))
            return;
        }

        const dbIdList: string[] = [];
        const dbIdMap = new Map<string, Node>();
        const connectionNodes = await this.getConnectionNodes()
        for (const cNode of connectionNodes) {
            if (!ProfileLifecycle.canExecute(cNode)) continue;
            if (cNode.dbType == DatabaseType.SQLITE || cNode.dbType == DatabaseType.DUCKDB) {
                const uid = cNode.label;
                dbIdList.push(uid)
                dbIdMap.set(uid, cNode)
                continue;
            }

            let schemaList: Node[];
            if (cNode.dbType == DatabaseType.MSSQL || cNode.dbType == DatabaseType.PG) {
                const tempList = DatabaseCache.getSchemaListOfConnection(cNode.uid);
                schemaList = [];
                for (const catalogNode of tempList ?? []) {
                    if (catalogNode instanceof UserGroup) continue;
                    schemaList.push(...(await catalogNode.getChildren()))
                }
            } else {
                schemaList = DatabaseCache.getSchemaListOfConnection(cNode.uid)
            }

            for (const schemaNode of schemaList ?? []) {
                if (schemaNode instanceof UserGroup || schemaNode instanceof CatalogNode) { continue }
                let uid = `${cNode.label}#${schemaNode.schema}`
                if (cNode.dbType == DatabaseType.PG || cNode.dbType == DatabaseType.MSSQL) {
                    uid = `${cNode.label}#${schemaNode.database}#${schemaNode.schema}`
                }
                dbIdList.push(uid)
                dbIdMap.set(uid, schemaNode)
            }

        }

        if (dbIdList.length == 0) {
            return;
        }

        vscode.window.showQuickPick(dbIdList).then(async (dbId) => {
            if (dbId) {
                const dbNode = dbIdMap.get(dbId);
                ConnectionManager.changeActive(dbNode!)
            }
        })

    }

}
