import { Console } from "@/common/Console"
import { GlobalState } from "@/common/state"
import { CatalogNode } from "@/model/database/catalogNode"
import { EsConnectionNode } from "@/model/es/model/esConnectionNode"
import { FTPConnectionNode } from "@/model/ftp/ftpConnectionNode"
import { InfoNode } from "@/model/other/infoNode"
import { RedisConnectionNode } from "@/model/redis/redisConnectionNode"
import { SSHConnectionNode } from "@/model/ssh/sshConnectionNode"
import { KafkaConnectionNode } from "@/model/kafka/kafkaConnectionNode"
import { Neo4jConnectionNode } from "@/model/neo4j/neo4jConnectionNode"
import { RabbitMQConnectionNode } from "@/model/rabbitmq/rabbitmqConnectionNode"
import { S3ConnectionNode } from "@/model/s3/s3ConnectionNode"
import { ZooKeeperConnectionNode } from "@/model/zookeeper/zookeeperConnectionNode"
import { CacheKey, DatabaseType } from "../common/constants"
import { ConnectionNode } from "../model/database/connectionNode"

import { UserGroup } from "../model/database/userGroup"
import { CommandKey, Node } from "../model/interface/node"
import { SSHConfig } from "../model/interface/sshConfig"
import type { SortMode } from "./sortMode"
import { aliasesOf } from "../common/databaseAliases"
import { DatabaseCache } from "../service/common/databaseCache"
import { ConnectionManager } from "../service/connectionManager"

import * as vscode from "vscode";

import { ClientManager } from "@/service/ssh/clientManager"
import { SecretStore } from "@/service/secretStore"
import { TagStore } from "@/service/tag/tagStore"
import { TagDecorationProvider } from "./tagDecorationProvider"
export class DbTreeDataProvider implements vscode.TreeDataProvider<Node> {

    public _onDidChangeTreeData: vscode.EventEmitter<Node> = new vscode.EventEmitter<Node>();
    public readonly onDidChangeTreeData: vscode.Event<Node> = this._onDidChangeTreeData.event;
    public static instances: DbTreeDataProvider[] = []

    constructor(protected context: vscode.ExtensionContext, public connectionKey: string) {
        DbTreeDataProvider.instances.push(this)
    }

    public getTreeItem(element: Node): Promise<vscode.TreeItem> | vscode.TreeItem {
        return element;
    }

    public getParent(element?: Node) {
        return element?.parent;
    }

    public async getChildren(element?: Node): Promise<Node[]> {
        return new Promise(async (res, rej) => {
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
            try {
                let mark = setTimeout(() => {
                    res([new InfoNode(`Connect time out!`)])
                    mark = null;
                }, element.connectTimeout || 5000);
                const children = await element.getChildren();
                if (mark) {
                    clearTimeout(mark)
                    for (const child of children) {
                        child.parent = element;
                    }
                    res(children);
                } else {
                    this.reload(element)
                }
            } catch (error) {
                res([new InfoNode(error)])
            }
        })
    }

    public async openConnection(connectionNode: ConnectionNode) {
        Console.log('Opening connection')
        if (connectionNode.dbType == DatabaseType.SSH) {
            try {
                connectionNode.ssh.key = connectionNode.key;
                await ClientManager.getSSH(connectionNode.ssh);
            } catch (error) {
                connectionNode.disable = true;
                throw error;
            }
        }
        connectionNode.disable = false;
        connectionNode.indent({ command: CommandKey.update })
    }

    public async disableConnection(connectionNode: ConnectionNode) {
        Console.log('Closing connection')
        if (connectionNode.dbType == DatabaseType.SSH) {
            ClientManager.closeSSH(connectionNode.ssh);
        }
        connectionNode.disable = true;
        connectionNode.indent({ command: CommandKey.update })
    }

    public async addConnection(node: Node) {

        const newKey = this.getKeyByNode(node)
        node.context = this.context.globalState

        // editing an existing connection: same key, same store
        if (node.connectionKey && node.connectionKey == newKey) {
            await node.indent({ command: CommandKey.update, connectionKey: newKey })
            return;
        }

        // a new connection, or one whose key changed: drop the old record first
        if (node.connectionKey) {
            await node.indent({ command: CommandKey.delete, connectionKey: node.connectionKey, refresh: false })
        }

        node.connectionKey = newKey
        await node.indent({ command: CommandKey.add, connectionKey: newKey })

    }

    private getKeyByNode(connectionNode: Node): string {
        // every database type is stored in the same place now
        return CacheKey.DATBASE_CONECTIONS;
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
            provider.updateDescription();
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

    private updateDescription(): void {
        if (!this.treeView) return;
        const parts: string[] = [];
        if (this.filter) parts.push(`filter: ${this.filter}`);
        const mode = DbTreeDataProvider.sortMode();
        if (mode != "name") {
            parts.push(`sort: ${mode == "type" ? "type" : "recent"}`);
        }
        this.treeView.description = parts.length ? parts.join(" · ") : undefined;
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
        node.lastUsedAt = now;
        try {
            const connections = GlobalState.get<{ [key: string]: any }>(node.connectionKey, {});
            const stored = connections[node.key];
            if (!stored) return;
            stored.lastUsedAt = now;
            await GlobalState.update(node.connectionKey, connections);
        } catch (error) {
            Console.log(`failed to record connection use: ${error?.message || error}`);
        }
    }

    /** Text the connection list is filtered by; empty means everything shows. */
    private filter = "";

    private treeView?: vscode.TreeView<Node>;

    public get currentFilter(): string {
        return this.filter;
    }

    public attachTreeView(treeView: vscode.TreeView<Node>): void {
        this.treeView = treeView;
    }

    /**
     * Filters the top level by connection name, host or tag name. Only the connection
     * list is filtered: expanding a match still shows its databases and tables.
     */
    public async applyFilter(text: string): Promise<void> {
        this.filter = (text || "").trim();
        this.updateDescription();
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
        this._onDidChangeTreeData.fire(element);
    }

    /**
     * refresh treeview context
     */
    public static refresh(element?: Node): void {
        for (const instance of this.instances) {
            instance._onDidChangeTreeData.fire(element);
        }
    }

    public static getInstnace() {
        return this.instances;
    }

    public async getConnectionNodes(): Promise<Node[]> {
        const connetKey = this.connectionKey;
        const connections = GlobalState.get<{ [key: string]: Node }>(connetKey, {});
        const nodes: Node[] = Object.keys(connections)
            .map(key => this.getNode(connections[key], key, connetKey));
        // the memento holds no credentials any more: they come back from the keychain
        await Promise.all(nodes.map(async (node) => {
            const secret = await SecretStore.load(node.key);
            if (secret) {
                SecretStore.apply(node, secret);
            }
        }));
        return nodes;
    }


    private getNode(connectInfo: Node, key: string, connectionKey: string) {
        if (!connectInfo.dbType) connectInfo.dbType = DatabaseType.MYSQL
        let node: Node;
        if (connectInfo.dbType == DatabaseType.ES) {
            node = new EsConnectionNode(key, connectInfo);
        } else if (connectInfo.dbType == DatabaseType.REDIS) {
            node = new RedisConnectionNode(key, connectInfo)
        } else if (connectInfo.dbType == DatabaseType.KAFKA) {
            node = new KafkaConnectionNode(key, connectInfo)
        } else if (connectInfo.dbType == DatabaseType.RABBITMQ) {
            node = new RabbitMQConnectionNode(key, connectInfo)
        } else if (connectInfo.dbType == DatabaseType.S3) {
            node = new S3ConnectionNode(key, connectInfo)
        } else if (connectInfo.dbType == DatabaseType.NEO4J) {
            node = new Neo4jConnectionNode(key, connectInfo)
        } else if (connectInfo.dbType == DatabaseType.ZOOKEEPER) {
            node = new ZooKeeperConnectionNode(key, connectInfo)
        } else if (connectInfo.dbType == DatabaseType.SSH) {
            // a plain SSH connection keeps its host, port and user at the top level and
            // has no nested ssh config: reading connectInfo.ssh here crashed the whole
            // tree as soon as one was saved
            const sshConfig: SSHConfig = connectInfo.ssh || {
                host: connectInfo.host,
                port: connectInfo.port,
                username: connectInfo.user,
                password: connectInfo.password,
            } as SSHConfig
            sshConfig.key = connectInfo.key
            node = new SSHConnectionNode(key, connectInfo, sshConfig, connectInfo.name)
        } else if (connectInfo.dbType == DatabaseType.FTP) {
            node = new FTPConnectionNode(key, connectInfo)
        } else {
            node = new ConnectionNode(key, connectInfo)
        }
        node.connectionKey = connectionKey;
        node.provider = this
        node.context = this.context.globalState
        // the tag color is painted through the file decoration provider
        node.resourceUri = TagDecorationProvider.uriFor(key)
        const tags = TagStore.resolve(node.tags)
        if (tags.length) {
            const names = tags.map((tag) => tag.name).join(", ")
            node.description = node.description ? `${node.description} · ${names}` : names
        }
        // Console.log(node.name + '&&&&&&'+ node.context)
        return node;
    }

    public async activeDb() {

        const node = ConnectionManager.getByActiveFile()
        if (node) {
            vscode.window.showErrorMessage(vscode.l10n.t("Query file can not change active database."))
            return;
        }

        const dbIdList: string[] = [];
        const dbIdMap = new Map<string, Node>();
        const connectionNodes = await this.getConnectionNodes()
        for (const cNode of connectionNodes) {
            if (cNode.dbType == DatabaseType.SQLITE || cNode.dbType == DatabaseType.DUCKDB) {
                const uid = cNode.label;
                dbIdList.push(uid)
                dbIdMap.set(uid, cNode)
                continue;
            }

            let schemaList: Node[];
            if (cNode.dbType == DatabaseType.MSSQL || cNode.dbType == DatabaseType.PG || cNode.dbType == DatabaseType.KINGBASE) {
                const tempList = DatabaseCache.getSchemaListOfConnection(cNode.uid);
                schemaList = [];
                for (const catalogNode of tempList) {
                    if (catalogNode instanceof UserGroup) continue;
                    schemaList.push(...(await catalogNode.getChildren()))
                }
            } else {
                schemaList = DatabaseCache.getSchemaListOfConnection(cNode.uid)
            }

            for (const schemaNode of schemaList) {
                if (schemaNode instanceof UserGroup || schemaNode instanceof CatalogNode) { continue }
                let uid = `${cNode.label}#${schemaNode.schema}`
                if (cNode.dbType == DatabaseType.PG || cNode.dbType == DatabaseType.MSSQL || cNode.dbType == DatabaseType.KINGBASE) {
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
                ConnectionManager.changeActive(dbNode)
            }
        })

    }

}
