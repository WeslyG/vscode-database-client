import { CacheKey, DatabaseType } from "@/common/constants"
import { FileManager, FileModel } from "@/common/filesManager"
import * as vscode from "vscode";
import { ConnectionManager } from "@/service/connectionManager"
import { resolve } from "path"
import { platform } from "os"
import { Disposable, window, workspace } from "vscode"
import { Global } from "../../common/global"
import { Util } from "../../common/util"
import { ViewManager } from "../../common/viewManager"
import { ConnectionNode } from "../../model/database/connectionNode"
import { Node } from "../../model/interface/node"
import { NodeUtil } from "../../model/nodeUtil"
import { DbTreeDataProvider } from "../../provider/treeDataProvider"
import { ClientManager } from "../ssh/clientManager"
import { readFileSync, writeFileSync } from "fs"
import { GlobalState } from "@/common/state"
import { TAG_COLORS, TagStore } from "@/service/tag/tagStore"
import { TagDecorationProvider } from "@/provider/tagDecorationProvider"

var commandExistsSync = require('command-exists').sync;

export class ConnectService {

    public async openConnect(provider: DbTreeDataProvider, connectionNode?: ConnectionNode) {
        let node: any;
        if (connectionNode) {
            node = { ...NodeUtil.removeParent(connectionNode) }
            if (node.ssh) {
                node.ssh.tunnelPort = null
                if (!node.ssh.algorithms) {
                    node.ssh.algorithms = { cipher: [] }
                }
            }
        }
        let plat: string = platform();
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
                    const exists = plat == 'win32' ? true : (commandExistsSync("sqlite3") || commandExistsSync("sqlite"));
                    handler.emit("sqliteState", exists)
                    handler.emit("tags", { tags: TagStore.all(), colors: TAG_COLORS })
                }).on("tagCreate", async (payload: { name: string; color?: string }) => {
                    try {
                        const tag = await TagStore.create(payload?.name, payload?.color);
                        handler.emit("tags", { tags: TagStore.all(), colors: TAG_COLORS, created: tag.id })
                        TagDecorationProvider.refresh()
                    } catch (error) {
                        window.showErrorMessage(error?.message || `${error}`)
                    }
                }).on("installSqlite", () => {
                    let command: string;
                    switch (plat) {
                        case 'darwin':
                            if (!commandExistsSync("brew")) {
                                window.showErrorMessage('Homebrew is required to install sqlite3')
                                return
                            }
                            command = `brew install sqlite3`
                            break;
                        case 'linux':
                            if (commandExistsSync("apt")) {
                                command = `sudo apt -y install sqlite`;
                            } else if (commandExistsSync("yum")) {
                                command = `sudo yum -y install sqlite3`;
                            } else if (commandExistsSync("dnf")) {
                                command = `sudo dnf install sqlite` // Fedora
                            } else {
                                command = `sudo pkg install -y sqlite3` // freebsd
                            }
                            break;
                        default: return;
                    }
                    const terminal = window.createTerminal("installSqlite")
                    terminal.sendText(command)
                    terminal.show()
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
                        window.showErrorMessage(`Create database fail: ${err?.message || err}`)
                    }
                }).on("connecting", async (data) => {
                    const connectionOption = data.connectionOption

                    let disposed = false
                    let responded = false
                    let timedOut = false
                    let timer: NodeJS.Timeout
                    let disposeListener: any
                    let connectId: string

                    const respond = (kind: "success" | "error", payload: any) => {
                        if (responded || disposed) return
                        responded = true
                        handler.emit(kind, payload)
                    }

                    const dropConnection = () => {
                        if (!connectId) return
                        try {
                            ConnectionManager.removeConnection(connectId)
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
                        connectId = node.getConnectId()

                        // The panel can be closed while we are still dialling: abort the
                        // attempt instead of leaving a half-open connection behind.
                        disposeListener = handler.panel && handler.panel.onDidDispose
                            ? handler.panel.onDidDispose(() => {
                                disposed = true
                                clearTimeout(timer)
                                dropConnection()
                            })
                            : null

                        node.initKey();

                        await Promise.race([this.connect(node), deadline])

                        if (disposed) {
                            dropConnection()
                            return
                        }

                        await provider.addConnection(node)
                        TagDecorationProvider.refresh()

                        const { key, connectionKey } = node
                        respond("success", { message: 'connect success!', key, connectionKey })
                    } catch (err) {
                        if (disposed) return
                        if (timedOut) {
                            respond("error", `Connection timed out after ${Math.round(timeoutMs / 1000)}s, host is not responding`)
                            return
                        }
                        respond("error", err?.message || `${err}`)
                    } finally {
                        clearTimeout(timer)
                        if (disposeListener && disposeListener.dispose) {
                            disposeListener.dispose()
                        }
                    }
                }).on("close", () => {
                    handler.panel.dispose()
                }).on("choose", ({ event, filters }) => {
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

    public async connect(connectionNode: Node): Promise<void> {
        if (connectionNode.dbType == DatabaseType.SSH) {
            connectionNode.ssh.key = connectionNode.key;
            await ClientManager.getSSH(connectionNode.ssh)
            connectionNode.disable = false;
            return;
        }
        ConnectionManager.removeConnection(connectionNode.getConnectId())
        await ConnectionManager.getConnection(connectionNode)
        connectionNode.disable = false;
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
            // imported connections go through the same write path as the form, so
            // credentials land in the keychain instead of the state file
            const connections = {}
            for (const key of Object.keys(imported)) {
                const node = Util.trim(NodeUtil.of({ ...imported[key], key }))
                connections[key] = await Node.serializeConnection(node)
            }
            await GlobalState.update(CacheKey.DATBASE_CONECTIONS, connections);
            DbTreeDataProvider.refresh();
        } catch (error) {
            window.showErrorMessage(vscode.l10n.t("Parse connect config fail!"))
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

    public trim(key: string, value: any): any {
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
