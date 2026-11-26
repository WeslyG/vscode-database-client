import { Console } from "@/common/Console"
import { GlobalState, WorkState } from "@/common/state"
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
import { DatabaseCache } from "../service/common/databaseCache"
import { ConnectionManager } from "../service/connectionManager"

import * as vscode from "vscode";

import { ClientManager } from "@/service/ssh/clientManager"
import { SecretStore } from "@/service/secretStore"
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
                res(await this.getConnectionNodes());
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

        node.context = node.global ? this.context.globalState : this.context.workspaceState

        const isGlobal = (node as any).isGlobal;
        const configNotChange = newKey == node.connectionKey && isGlobal == node.global
        if (configNotChange) {
            await node.indent({ command: CommandKey.update })
            return;
        }

        // config has change, remove old connection.
        if (isGlobal != null) {
            node.context = isGlobal ? this.context.globalState : this.context.workspaceState
            await node.indent({ command: CommandKey.delete, connectionKey: node.connectionKey, refresh: false })
            node.context = node.global ? this.context.globalState : this.context.workspaceState
        }

        node.connectionKey = newKey
        await node.indent({ command: CommandKey.add, connectionKey: newKey })

    }

    private getKeyByNode(connectionNode: Node): string {
        // every database type is stored in the same place now
        return CacheKey.DATBASE_CONECTIONS;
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
        const globalConnections = GlobalState.get<{ [key: string]: Node }>(connetKey, {});
        const workspaceConnections = WorkState.get<{ [key: string]: Node }>(connetKey, {});
        const nodes: Node[] = [];
        nodes.push(...Object.keys(workspaceConnections).map(key => this.getNode(workspaceConnections[key], key, false, connetKey)));
        nodes.push(...Object.keys(globalConnections).map(key => this.getNode(globalConnections[key], key, true, connetKey)));
        // the memento holds no credentials any more: they come back from the keychain
        await Promise.all(nodes.map(async (node) => {
            const secret = await SecretStore.load(node.key, !!node.global);
            if (secret) {
                SecretStore.apply(node, secret);
            }
        }));
        return nodes;
    }

    /**
     * Keeps the first four characters and stars the rest, so a connection name is
     * still recognisable in a screenshot without spelling out the host or the
     * customer it belongs to.
     */
    private maskName(str: string, keep = 4): string {
        if (!str) {
            return str;
        }
        if (str.length <= keep) {
            return str;
        }
        return str.slice(0, keep) + '*'.repeat(str.length - keep);
    }

    public static namesHidden(): boolean {
        return GlobalState.get<number>("hideName", 0) == 1;
    }

    /** Flips the masking flag, publishes it for the toolbar and reloads the tree. */
    public static async toggleNames(): Promise<void> {
        const next = DbTreeDataProvider.namesHidden() ? 0 : 1;
        // the reload reads the flag synchronously, so it has to land first
        await GlobalState.update("hideName", next);
        await vscode.commands.executeCommand("setContext", "dbclient.namesHidden", next == 1);
        for (const provider of DbTreeDataProvider.instances) {
            provider.reload();
        }
    }

    private getNode(connectInfo: Node, key: string, global: boolean, connectionKey: string) {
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
            connectInfo.ssh.key = connectInfo.key
            node = new SSHConnectionNode(key, connectInfo, connectInfo.ssh, connectInfo.name)
        } else if (connectInfo.dbType == DatabaseType.FTP) {
            node = new FTPConnectionNode(key, connectInfo)
        } else {
            node = new ConnectionNode(key, connectInfo)
        }
        // the tree renders label/description, not name: masking name alone left the
        // real host on screen
        if (DbTreeDataProvider.namesHidden()) {
            if (typeof node.label === "string") {
                node.label = this.maskName(node.label);
            }
            if (typeof node.description === "string") {
                node.description = this.maskName(node.description);
            }
            node.name = this.maskName(node.name);
        }
        node.connectionKey = connectionKey;
        node.provider = this
        node.global = global;
        node.context = node.global ? this.context.globalState : this.context.workspaceState;
        if (!node.global) {
            node.description = `${node.description || ''} workspace`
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
