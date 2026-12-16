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
import { Node } from "../../model/interface/node"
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
            node = { ...NodeUtil.removeParent(connectionNode) } as Node
            if (node.ssh) {
                node.ssh = { ...node.ssh }
                if (!node.ssh.algorithms) {
                    node.ssh.algorithms = { cipher: [] }
                }
            }
        }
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
                        const node: Node = Util.trim(NodeUtil.of(connectionOption))
                        node.initKey();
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
                        await provider.addConnection(node)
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
            const raw = JSON.parse(configContent)
            const imported = { ...(raw?.global || {}), ...(raw?.workspace || {}) }
            const saved = GlobalState.get<Record<string, Node>>(CacheKey.DATBASE_CONECTIONS, {});
            const invalid = new Set(Object.keys(saved).filter(key => !(key in imported)));
            // imported connections go through the same write path as the form, so
            // credentials land in the keychain instead of the state file
            const connections: Record<string, unknown> = {}
            for (const key of Object.keys(imported)) {
                const node = Util.trim(NodeUtil.of({ ...imported[key], key }))
                if (saved[key] && (node.disable || await Node.changed(saved[key], node))) invalid.add(key);
                connections[key] = await Node.serializeConnection(node)
            }
            await GlobalState.update(CacheKey.DATBASE_CONECTIONS, connections);
            for (const key of invalid) ConnectionManager.closeProfile(key);
            DbTreeDataProvider.refresh();
        } catch (error) {
            Console.reportError(error, vscode.l10n.t("Parse connect config fail"))
        }
    }

    public openConfig() {

        // one flat block: the export no longer carries credentials, and there is no
        // workspace scope to keep apart
        const connectonConfig = GlobalState.get(CacheKey.DATBASE_CONECTIONS, {});

        FileManager.record("config.json", JSON.stringify(connectonConfig, this.trim, 2), FileModel.WRITE).then(filePath => {
            FileManager.show(filePath)
        })

    }

    public trim(key: string, value: unknown): unknown {
        switch (key) {
            case "iconPath":
            case "contextValue":
            case "parent":
            case "key":
            case "label":
            case "id":
            case "resourceUri":
            case "pattern":
            case "level":
            case "tooltip":
            case "descriptionz":
            case "collapsibleState":
            case "terminalService":
            case "forwardService":
            case "file":
            case "parentName":
            case "connectionKey":
            case "sshConfig":
            case "fullPath":
            case "uid":
            case "command":
            case "dialect":
            case "provider":
            case "context":
                return undefined;
        }
        return value;
    }

}
