import { ProfileLifecycle } from "@/service/profileLifecycle";
import { CacheKey, DatabaseType } from "@/common/constants"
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
import { GlobalState } from "@/common/state"
import { TAG_COLORS, TagStore } from "@/service/tag/tagStore"


export class ConnectService {

    public async openConnect(provider: DbTreeDataProvider, connectionNode?: ConnectionNode) {
        let node: Node | undefined;
        let version = connectionNode && ProfileLifecycle.generation(connectionNode);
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
                    const connectionOption = data.connectionOption

                    let disposed = false
                    let responded = false
                    let timedOut = false
                    let timer: NodeJS.Timeout | undefined
                    let disposeListener: vscode.Disposable | null = null
                    let connectId: string

                    const respond = (kind: "success" | "error", payload: unknown) => {
                        if (responded || disposed) return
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
                        if (previous && !initial) throw new Error(ProfileLifecycle.closedMessage());
                        let intent: CredentialIntent = "preserve";
                        if (plaintext || JSON.stringify(credentials) !== JSON.stringify(initial ?? {})) {
                            if (connectionNode && DbTreeDataProvider.credentialsUnavailable(connectionNode)) {
                                throw SecretStore.unavailable();
                            }
                            intent = SecretStore.isEmpty(credentials) ? "clear" : "replace";
                        }
                        if (version !== undefined && version !== ProfileLifecycle.version(node.key)) {
                            throw new Error(ProfileLifecycle.closedMessage());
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

                        if (disposed) {
                            dropConnection()
                            return
                        }

                        if (!ProfileLifecycle.isCurrent(node)) throw new Error(ProfileLifecycle.closedMessage());
                        await provider.addConnection(node, intent)
                        initial = credentials;
                        version = ProfileLifecycle.version(node.key);

                        const { key, connectionKey } = node
                        respond("success", { message: 'connect success!', key, connectionKey })
                    } catch (err) {
                        if (disposed) return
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
                this.saveConfig(configPath)
            }
        });
    }

    private static async saveConfig(path: string) {
        const configContent = readFileSync(path, { encoding: 'utf8' })
        try {
            const imported = JSON.parse(configContent);
            const saved = GlobalState.get<Record<string, Node>>(CacheKey.DATBASE_CONECTIONS, {});
            const invalid = new Set<string>();
            const connections: Record<string, unknown> = {};
            if (!imported || Array.isArray(imported) || typeof imported !== "object"
                || Object.keys(saved).length !== Object.keys(imported).length) throw new Error(vscode.l10n.t("Parse connect config fail"));
            for (const key of Object.keys(saved)) {
                Node.requireProtected(saved[key]);
                if (!Object.prototype.hasOwnProperty.call(imported, key) || !imported[key]?.dbType
                    || !SecretStore.isEmpty(SecretStore.extract(imported[key]))) {
                    throw new Error(vscode.l10n.t("Parse connect config fail"));
                }
                const node = Util.trim(NodeUtil.of({ ...imported[key], key }));
                if (node.disable || await Node.changed(saved[key], node, "preserve")) invalid.add(key);
                connections[key] = await Node.serializeConnection(node, "preserve");
            }
            await GlobalState.update(CacheKey.DATBASE_CONECTIONS, connections);
            for (const key of invalid) ConnectionManager.closeProfile(key);
            DbTreeDataProvider.refresh();
        } catch (error) {
            // JSON.parse can include the offending plaintext in its message.
            Console.reportError(error instanceof SyntaxError ? new Error(vscode.l10n.t("Parse connect config fail")) : error);
        }
    }

    public async openConfig() {
        const saved = GlobalState.get<Record<string, Node>>(CacheKey.DATBASE_CONECTIONS, {});
        const profiles = Object.fromEntries(Object.entries(saved).map(([key, profile]) => [key, NodeUtil.publicConnection(profile)]));
        const filePath = await FileManager.record("config.json", JSON.stringify(profiles, null, 2), FileModel.WRITE);
        FileManager.show(filePath);
    }
}
