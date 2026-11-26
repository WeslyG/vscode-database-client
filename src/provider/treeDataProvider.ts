import { Console } from "@/common/Console";
import { GlobalState, WorkState } from "@/common/state";
import { CatalogNode } from "@/model/database/catalogNode";
import { EsConnectionNode } from "@/model/es/model/esConnectionNode";
import { FTPConnectionNode } from "@/model/ftp/ftpConnectionNode";
import { InfoNode } from "@/model/other/infoNode";
import { RedisConnectionNode } from "@/model/redis/redisConnectionNode";
import { SSHConnectionNode } from "@/model/ssh/sshConnectionNode";
import { KafkaConnectionNode } from "@/model/kafka/kafkaConnectionNode";
import { Neo4jConnectionNode } from "@/model/neo4j/neo4jConnectionNode";
import { RabbitMQConnectionNode } from "@/model/rabbitmq/rabbitmqConnectionNode";
import { S3ConnectionNode } from "@/model/s3/s3ConnectionNode";
import { ZooKeeperConnectionNode } from "@/model/zookeeper/zookeeperConnectionNode";
import { CacheKey, DatabaseType } from "../common/constants";
import { ConnectionNode } from "../model/database/connectionNode";
import { SchemaNode } from "../model/database/schemaNode";
import { UserGroup } from "../model/database/userGroup";
import { CommandKey, Node } from "../model/interface/node";
import { DatabaseCache } from "../service/common/databaseCache";
import { ConnectionManager } from "../service/connectionManager";
import { Util } from "../common/util";
import * as vscode from "vscode";
import { QueryUnit } from "@/service/queryUnit";
import { ClientManager } from "@/service/ssh/clientManager";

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
        // 如果是 SSH 连接，需要实际建立连接
        if (connectionNode.dbType == DatabaseType.SSH) {
            try {
                connectionNode.ssh.key = connectionNode.key;
                await ClientManager.getSSH(connectionNode.ssh);
            } catch (error) {
                // 如果连接失败，恢复 disable 状态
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

    // 添加本地连接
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
            // 全局配置还是当前工作空间
            node.context = isGlobal ? this.context.globalState : this.context.workspaceState
            // 删除已存在的相同连接
            await node.indent({ command: CommandKey.delete, connectionKey: node.connectionKey, refresh: false })
            node.context = node.global ? this.context.globalState : this.context.workspaceState
        }

        node.connectionKey = newKey
        // 添加新连接，存储到context中。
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
        // one tree for every database: read the current key plus the legacy
        // "nosql" key so connections saved by older versions are not lost
        const keys = [this.connectionKey];
        if (!keys.includes(CacheKey.NOSQL_CONNECTION)) {
            keys.push(CacheKey.NOSQL_CONNECTION);
        }

        const nodes: Node[] = [];
        for (const connetKey of keys) {
            const globalConnections = GlobalState.get<{ [key: string]: Node }>(connetKey, {});
            const workspaceConnections = WorkState.get<{ [key: string]: Node }>(connetKey, {});
            nodes.push(...Object.keys(workspaceConnections).map(key => this.getNode(workspaceConnections[key], key, false, connetKey)));
            nodes.push(...Object.keys(globalConnections).map(key => this.getNode(globalConnections[key], key, true, connetKey)));
        }
        return nodes;
    }

    // 替换喂*号
    private  replaceFromFourthChar(str, len = 5) {
        if (!str) {
            return str;
        }
        // 如果字符串长度小于4，则直接返回原字符串或根据需要调整
        if (str.length < len) {
          return str; // 或者你可以选择返回前几个字符加*  
        }
          
        // 提取前三个字符
        let firstThreeChars = str.slice(0, len - 1);
        // 计算剩余字符的数量
        let remainingChars = str.length - (len - 1) ;
        // 生成相应数量的*
        let stars = '*'.repeat(remainingChars);
        // 拼接前三个字符和*
        return firstThreeChars + stars;
    }


    private getNode(connectInfo: Node, key: string, global: boolean, connectionKey: string) {
        // 兼容老版本的连接信息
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
        // 防窥模式
        let hideName = GlobalState.get('hideName', 0);
        if (hideName == 1) {
            node.name = this.replaceFromFourthChar(node.name);
        }
        node.connectionKey = connectionKey;
        node.provider = this
        node.global = global;
        // 这里context存在才能支持关闭连接等功能
        node.context = node.global ? this.context.globalState : this.context.workspaceState;
        if (!node.global) {
            node.description = `${node.description || ''} workspace`
        }
        // Console.log(node.name + '&&&&&&'+ node.context)
        return node;
    }

    // 激活数据库，激活主要用于辨别执行SQL脚本时默认查询哪个数据库。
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
