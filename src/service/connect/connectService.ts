import { ProfileLifecycle } from "@/service/profileLifecycle";
import { CacheKey, DatabaseType } from "@/common/constants"
import { isDeepStrictEqual } from "util"
import { invalidConfig, parseProfileConfig, requireCompleteConfig } from "./profileConfig"
import { randomUUID } from "crypto"
import { Console } from "@/common/Console"
import { FileManager, FileModel } from "@/common/filesManager"
import * as vscode from "vscode";
import { ConnectionManager } from "@/service/connectionManager"
import { resolve } from "path"
import { Disposable, window, workspace } from "vscode"
import { Global } from "../../common/global"
import { Util } from "../../common/util"
import { ViewManager } from "../../common/viewManager"
import { ConnectionNode } from "../../model/database/connectionNode"
import { CredentialIntent, Node } from "../../model/interface/node"
import { SecretStore } from "../secretStore"
import { NodeUtil } from "../../model/nodeUtil"
import { DbTreeDataProvider } from "../../provider/treeDataProvider"
import { SshSessions } from "../ssh/sshSession"
import { readFileSync, writeFileSync } from "fs"
import { GlobalState, ProfileRecoveryError } from "@/common/state"
import { TAG_COLORS, TagStore } from "@/service/tag/tagStore"


export class ConnectService {

    private static readonly attempts = new WeakMap<object, symbol>();
    private static config?: { path: string; profiles: Record<string, Record<string, unknown>>; versions: number[] };

    public async openConnect(provider: DbTreeDataProvider, connectionNode?: ConnectionNode) {
        let node: Node | undefined;
        let revision = connectionNode && Node.revision(connectionNode);
        if (connectionNode) {
            node = { ...NodeUtil.publicConnection(connectionNode), key: connectionNode.key,
                connectionKey: connectionNode.connectionKey } as Node;
            // Keep the original endpoints editable if they need correction.
            for (const field of ["host", "endpoint", "brokers", "managementUrl", "sentinels"] as const) {
                if (connectionNode[field]) node[field] = connectionNode[field];
            }
            if (node.ssh && connectionNode.ssh) {
                node.ssh.host = connectionNode.ssh.host;
                node.ssh.algorithms ??= { cipher: [] };
            }
            SecretStore.apply(node, SecretStore.extract(connectionNode));
            // The standalone SSH form edits the nested password only.
            if (node.dbType === DatabaseType.SSH && node.ssh) node.password = undefined;
        }
        let initial = node && SecretStore.extract(node);
        ViewManager.createWebviewPanel({
            path: "app", title: connectionNode
                ? vscode.l10n.t("edit")
                : vscode.l10n.t("connect"),
            splitView: false, iconPath: Global.getExtPath("resources", "icon", "connection.svg"),
            eventHandler: (handler) => {
                const panel = handler.panel ?? handler;
                ConnectService.attempts.delete(panel);
                handler.on("init", () => {
                    handler.emit('route', 'connect')
                }).on("route-connect", async () => {
                    if (node) {
                        handler.emit("edit", node)
                    } else {
                        handler.emit("connect")
                    }
                    handler.emit("tags", { tags: TagStore.all(), colors: TAG_COLORS })
                }).on("tagCreate", async (payload: { name: string; color?: string }) => {
                    try {
                        const tag = await TagStore.create(payload?.name, payload?.color);
                        handler.emit("tags", { tags: TagStore.all(), colors: TAG_COLORS, created: tag.id })
                    } catch (error) {
                        Console.reportError(error, "Create tag failed")
                    }
                }).on("createSqlite", async () => {
                    const uri = await window.showSaveDialog({
                        title: 'Create SQLite database',
                        saveLabel: 'Create',
                        filters: { SQLite: ['db', 'sqlite', 'sqlite3'] },
                        defaultUri: vscode.Uri.file(resolve(require('os').homedir(), 'database.db')),
                    })
                    if (!uri) {
                        return
                    }
                    try {
                        // an empty file is a valid starting point: sqlite initialises it on open
                        writeFileSync(uri.fsPath, '')
                        handler.emit("choose", { event: 'sqlite', path: uri.fsPath })
                        window.showInformationMessage(`Created ${uri.fsPath}`)
                    } catch (err) {
                        Console.reportError(err, "Create database failed")
                    }
                }).on("connecting", async (data: { connectionOption: Node }) => {
                    const attempt = Symbol();
                    ConnectService.attempts.set(panel, attempt);
                    const current = () => !disposed && ConnectService.attempts.get(panel) === attempt;
                    const expected = revision;
                    const connectionOption = data.connectionOption

                    let disposed = false
                    let responded = false
                    let timedOut = false
                    let timer: NodeJS.Timeout | undefined
                    let disposeListener: vscode.Disposable | null = null
                    let connectId: string

                    const respond = (kind: "success" | "error", payload: unknown) => {
                        if (responded || !current()) return
                        responded = true
                        handler.emit(kind, payload)
                    }

                    const dropConnection = () => {
                        if (!connectId) return
                        try {
                            if (connectionOption.dbType === DatabaseType.SSH && connectionOption.ssh) {
                                SshSessions.close(connectionOption.ssh, connectId);
                            } else {
                                ConnectionManager.removeConnection(connectId)
                            }
                        } catch (e) {
                            // nothing to clean up
                        }
                    }

                    // An unreachable host otherwise keeps the spinner for a minute or
                    // more (TCP retries), so give every attempt a hard deadline.
                    const timeoutMs = Number(connectionOption.connectTimeout) > 0
                        ? Number(connectionOption.connectTimeout)
                        : 8000
                    const deadline = new Promise<never>((_, reject) => {
                        timer = setTimeout(() => {
                            timedOut = true
                            dropConnection()
                            reject(new Error(`Connection timed out after ${Math.round(timeoutMs / 1000)}s`))
                        }, timeoutMs)
                    })

                    try {
                        if (initial) SecretStore.requireComplete(initial, connectionOption);
                        const credentials = SecretStore.extract(connectionOption);
                        // Trim form metadata without changing whitespace in credentials.
                        const node = Util.trim(NodeUtil.of(connectionOption));
                        SecretStore.apply(node, credentials);
                        node.initKey();
                        if (NodeUtil.hasUnsafeEndpoint(node)) throw new Error(vscode.l10n.t("Remove credentials from endpoint URLs in Edit Connection and use the authentication fields."));
                        const previous = GlobalState.get<Record<string, Node>>(CacheKey.DATBASE_CONECTIONS, {})[node.key];
                        const plaintext = previous && !SecretStore.isEmpty(SecretStore.extract(previous));
                        if (expected) Node.checkRevision(expected, node.key, previous);
                        else if (previous || node.connectionKey) throw GlobalState.staleProfile();
                        let intent: CredentialIntent = "preserve";
                        if (plaintext || JSON.stringify(credentials) !== JSON.stringify(initial ?? {})) {
                            if (connectionNode && DbTreeDataProvider.credentialsUnavailable(connectionNode)) {
                                throw SecretStore.unavailable();
                            }
                            intent = SecretStore.isEmpty(credentials) ? "clear" : "replace";
                        }
                        // A trial login must not reuse or cancel the current profile's
                        // socket, particularly when only the password changed.
                        connectId = `form_${node.key}_${randomUUID()}`;

                        // The panel can be closed while we are still dialling: abort the
                        // attempt instead of leaving a half-open connection behind.
                        disposeListener = handler.panel && handler.panel.onDidDispose
                            ? handler.panel.onDidDispose(() => {
                                disposed = true
                                clearTimeout(timer)
                                dropConnection()
                            })
                            : null

                        await Promise.race([this.connect(node, connectId), deadline])

                        clearTimeout(timer);
                        if (!current()) return;
                        if (!ProfileLifecycle.isCurrent(node)) throw GlobalState.staleProfile();
                        await provider.addConnection(node, intent, expected, current);
                        initial = credentials;
                        revision = Node.revision(node);

                        const { key, connectionKey } = node
                        respond("success", { message: 'connect success!', key, connectionKey })
                    } catch (err) {
                        if (!current()) {
                            if (err instanceof ProfileRecoveryError) Console.reportError(err);
                            return;
                        }
                        if (timedOut) {
                            respond("error", `Connection timed out after ${Math.round(timeoutMs / 1000)}s, host is not responding`)
                            return
                        }
                        respond("error", err instanceof Error ? (err.message || `${err}`) : `${err}`)
                    } finally {
                        clearTimeout(timer)
                        dropConnection()
                        if (disposeListener && disposeListener.dispose) {
                            disposeListener.dispose()
                        }
                    }
                }).on("close", () => {
                    handler.panel.dispose()
                }).on("choose", ({ event, filters }: { event: string; filters: Record<string, string[]> }) => {
                    window.showOpenDialog({ filters }).then((uris) => {
                        // showOpenDialog resolves to undefined when the dialog is dismissed
                        const uri = uris ? uris[0] : undefined
                        if (uri) {
                            handler.emit("choose", { event, path: uri.fsPath })
                        }
                    })
                })
            }
        });
    }

    private async connect(connectionNode: Node, sessionId: string): Promise<void> {
        connectionNode.disable = false;
        ProfileLifecycle.generation(connectionNode);
        if (connectionNode.dbType == DatabaseType.SSH) {
            const ssh = connectionNode.ssh;
            if (!ssh) {
                throw new Error("SSH configuration is missing.");
            }
            ssh.key = connectionNode.key;
            await SshSessions.getSession(ssh, { sessionId })
            return;
        }
        await ConnectionManager.getConnection(connectionNode, { sessionId, validation: true })
    }

    static listenConfig(): Disposable {
        const configPath = resolve(FileManager.getPath("config.json"))
        return workspace.onDidSaveTextDocument(e => {
            const changePath = resolve(e.uri.fsPath);
            if (changePath == configPath) {
                void this.saveConfig(configPath, e.getText())
            }
        });
    }

    private static snapshot(path: string, saved: Record<string, Node>) {
        const profiles = Object.fromEntries(Object.entries(saved).map(([id, record]) => [id, NodeUtil.publicConnection(record)]));
        return { path: resolve(path), profiles, versions: Object.keys(saved).map(id => ProfileLifecycle.version(id)) };
    }

    private static async saveConfig(path: string, text?: string) {
        try {
            const original = this.config;
            const imported = parseProfileConfig(text ?? readFileSync(path, "utf8"));
            await GlobalState.withProfiles(async () => {
                const key = CacheKey.DATBASE_CONECTIONS;
                const saved = GlobalState.get<Record<string, Node>>(key, {});
                if (!original || this.config !== original || !isDeepStrictEqual(original, this.snapshot(path, saved))) {
                    throw GlobalState.staleProfile();
                }
                requireCompleteConfig(original.profiles, imported);
                const connections: Record<string, Node> = {};
                const invalid = new Set<string>();
                for (const [id, previous] of Object.entries(saved)) {
                    Node.requireProtected(previous);
                    const node = imported[id] as unknown as Node;
                    if ((node.disable && !previous.disable) || await Node.changed(previous, node, "preserve")) invalid.add(id);
                    connections[id] = await Node.serializeConnection(node, "preserve") as unknown as Node;
                }
                await GlobalState.saveProfiles(key, saved, connections, () => {
                    if (Object.keys(saved).some((id, i) => ProfileLifecycle.version(id) !== original.versions[i])) {
                        throw GlobalState.staleProfile();
                    }
                });
                for (const id of invalid) ConnectionManager.closeProfile(id);
                this.config = this.snapshot(path, connections);
                DbTreeDataProvider.refresh();
            });
        } catch (error) {
            Console.reportError(error instanceof Error && !(error instanceof SyntaxError) ? error : invalidConfig());
        }
    }

    public async openConfig() {
        const path = await GlobalState.withProfiles(async () => {
            const configPath = FileManager.getPath("config.json");
            if (workspace.textDocuments?.some(doc => resolve(doc.uri.fsPath) === resolve(configPath) && doc.isDirty)) {
                throw GlobalState.staleProfile();
            }
            const saved = GlobalState.get<Record<string, Node>>(CacheKey.DATBASE_CONECTIONS, {});
            const snapshot = ConnectService.snapshot(configPath, saved);
            const file = await FileManager.record("config.json", JSON.stringify(snapshot.profiles, null, 2), FileModel.WRITE);
            ConnectService.config = { ...snapshot, path: resolve(file) };
            return file;
        });
        await FileManager.show(path);
    }
}
