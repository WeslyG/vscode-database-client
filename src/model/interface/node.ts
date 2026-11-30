import { Console } from "@/common/Console"

import { DatabaseType, ModelType, isConnectionContext } from "@/common/constants"
import { getKey, GlobalState } from "@/common/state"
import { Util } from "@/common/util"
import type { DbTreeDataProvider } from "@/provider/treeDataProvider"
import { ConnectionManager } from "@/service/connectionManager"
import { SecretStore } from "@/service/secretStore"
import { SqlDialect } from "@/service/dialect/sqlDialect"
import { QueryUnit } from "@/service/queryUnit"
import { ServiceManager } from "@/service/serviceManager"
import { AvailabilityRegistry, AvailabilitySnapshot } from "@/service/connect/availability"
import { platform } from "os"
import * as vscode from "vscode";
import { Memento } from "vscode"
var commandExistsSync = require('command-exists').sync;
import { DatabaseCache } from "../../service/common/databaseCache"
import { NodeUtil } from "../nodeUtil"
import { CopyAble } from "./copyAble"
import { SSHConfig } from "./sshConfig"

interface SwitchOpt {
    withSchema?: boolean;
    schema?: string;
}

export abstract class Node extends vscode.TreeItem implements CopyAble {

    public pinedTablesMap?:object = {};
    public pinedTables?: string[] = [];
    public host!: string;
    public port!: number;
    public user!: string;
    public password?: string;
    public dbType?: DatabaseType;
    public dialect?: SqlDialect;
    public database?: string;
    public schema!: string;
    public name?: string;
    public timezone?: string;
    public connectTimeout?: number;
    public requestTimeout?: number;
    public includeDatabases?: string;
    public connectionUrl?: string;
    /**
     * ssh
     */
    public usingSSH?: boolean;
    public ssh?: SSHConfig;

    /**
     * status
     */
    public connectionKey!: string;
    public description!: string;
    public disable?: boolean;

    /**
     * using to distingush connectHolder, childCache, elementState
     */
    public uid!: string;
    public key!: string;
    public provider?: DbTreeDataProvider;
    public context?: Memento;
    public parent?: Node;

    public useSSL?: boolean;
    public caPath?: string;
    public clientCertPath?: string;
    public clientKeyPath?: string;
    /**
     * Verify the server certificate against caPath. Off by default: a self-signed
     * certificate is the common case, and TLS that refuses to start is worse than TLS
     * without verification. Turned on, a wrong or missing certificate is refused.
     */
    public sslVerify?: boolean;

    /**
     * sqlite only
     */
    public dbPath?: string;

    /**
      * mssql only
      */
    public encrypt?: boolean;
    public instanceName?: string;
    public domain?: string;
    public authType?: string;

    /**
     * es only
     */
    public scheme!: string;
    public esAuth!: string;
    public esToken!: string;
    /**
     * using when ssh tunnel
     */
    public esUrl!: string;

    /**
     * kafka only
     */
    public brokers?: string;
    public clientId?: string;
    public kafkaAuth?: "none" | "plain" | "scram-sha-256" | "scram-sha-512";

    /**
     * rabbitmq only
     */
    public vhost?: string;
    public managementPort?: number;
    public managementUrl?: string;
    public managementUseSSL?: boolean;

    /**
     * s3 only
     */
    public region?: string;
    public endpoint?: string;
    public accessKeyId?: string;
    public secretAccessKey?: string;
    public sessionToken?: string;
    public bucket?: string;
    public forcePathStyle?: boolean;

    /**
     * zookeeper only
     */
    public zookeeperAuthScheme?: string;

    /**
     * cassandra only
     */
    public localDataCenter?: string;

    /**
     * redis only: how to reach the deployment. "cluster" reads host as a comma separated
     * list of nodes, "sentinel" asks the sentinels for the master.
     */
    public redisMode?: string;
    public sentinelMaster?: string;
    public sentinels?: string;

    /**
     * mongodb only: the replica set to join when host lists its members
     */
    public replicaSet?: string;

    /**
     * encoding, ftp only
     */
    public encoding!: string;
    public showHidden!: boolean;

    /**
     * Ids of the tags this connection is marked with, see TagStore.
     */
    public tags?: string[];

    /**
     * Timestamp of the last successful connect, used by the "recent" sort.
     */
    public lastUsedAt?: number;

    constructor(public label: string) {
        super(label)
    }
    copyName(): void {
        Util.copyToBoard(this.label)
    }

    protected init(source: Node) {
        this.pinedTablesMap = source?.pinedTablesMap ? source.pinedTablesMap : undefined
        this.pinedTables = source?.pinedTables ? source?.pinedTables : []
        this.host = source.host
        this.port = source.port
        this.user = source.user
        this.password = source.password
        this.timezone = source.timezone
        this.useSSL = source.useSSL
        this.sslVerify = source.sslVerify
        this.caPath = source.caPath
        this.redisMode = source.redisMode
        this.sentinelMaster = source.sentinelMaster
        this.sentinels = source.sentinels
        this.replicaSet = source.replicaSet
        this.clientCertPath = source.clientCertPath
        this.clientKeyPath = source.clientKeyPath
        this.ssh = source.ssh
        this.usingSSH = source.usingSSH
        this.scheme = source.scheme
        this.esAuth = source.esAuth
        this.esToken = source.esToken
        this.brokers = source.brokers
        this.clientId = source.clientId
        this.kafkaAuth = source.kafkaAuth
        this.vhost = source.vhost
        this.managementPort = source.managementPort
        this.managementUrl = source.managementUrl
        this.managementUseSSL = source.managementUseSSL
        this.region = source.region
        this.endpoint = source.endpoint
        this.accessKeyId = source.accessKeyId
        this.secretAccessKey = source.secretAccessKey
        this.sessionToken = source.sessionToken
        this.bucket = source.bucket
        this.forcePathStyle = source.forcePathStyle
        this.zookeeperAuthScheme = source.zookeeperAuthScheme
        this.localDataCenter = source.localDataCenter
        this.encoding = source.encoding
        this.showHidden = source.showHidden
        this.tags = source.tags ? [...source.tags] : undefined
        this.lastUsedAt = source.lastUsedAt
        this.connectionKey = source.connectionKey
        this.dbType = source.dbType
        this.connectionUrl = source.connectionUrl
        if (source.connectTimeout) {
            this.connectTimeout = parseInt(String(source.connectTimeout))
            source.connectTimeout = parseInt(String(source.connectTimeout))
        }
        if (source.requestTimeout) {
            this.requestTimeout = parseInt(String(source.requestTimeout))
            source.requestTimeout = parseInt(String(source.requestTimeout))
        }
        this.encrypt = source.encrypt
        this.instanceName = source.instanceName
        this.dbPath = source.dbPath
        this.domain = source.domain
        this.authType = source.authType
        this.disable = source.disable
        this.includeDatabases = source.includeDatabases
        if (!this.database) this.database = source.database
        if (!this.schema) this.schema = source.schema
        if (!this.provider) this.provider = source.provider
        if (!this.context) this.context = source.context
        // init dialect
        if (!this.dialect && this.dbType && this.dbType != DatabaseType.REDIS && this.dbType != DatabaseType.KAFKA && this.dbType != DatabaseType.RABBITMQ && this.dbType != DatabaseType.S3 && this.dbType != DatabaseType.NEO4J && this.dbType != DatabaseType.ZOOKEEPER && this.dbType != DatabaseType.ETCD && this.dbType != DatabaseType.SMB) {
            this.dialect = ServiceManager.getDialect(this.dbType)
        }
        // A connection that was never opened is not "disable = false" but undefined, and
        // it still renders as closed: without this it could only be opened from the
        // context menu, since clicking an unexpandable item does nothing.
        if (this.disable || (this.disable == undefined && Node.isConnectionContext(this.contextValue))) {
            this.command = { command: "dbclient.connection.open", title: vscode.l10n.t("Open Connection"), arguments: [this] }
        }
        this.key = source.key || this.key;
        this.initUid();
        // init tree state
        this.collapsibleState = DatabaseCache.getElementState(this)
    }

    /** Tree items that stand for a connection, as opposed to its children. */
    public static isConnectionContext(contextValue?: string): boolean {
        return isConnectionContext(contextValue)
    }

    public initKey() {
        if (this.key) return this.key;
        this.key = new Date().getTime() + "";
    }

    /** The description and icon before an availability badge was drawn on this item. */
    private badgeBase: { description: string; iconPath: unknown } | null = null;

    /**
     * Draws reachability on the tree item: a spinner while a connect runs, a broken link and
     * the reason once it failed. It only reads the registry - opening a socket is the
     * ConnectionManager's job - so a tree full of unreachable connections costs nothing.
     */
    public applyAvailability(snapshot: AvailabilitySnapshot = AvailabilityRegistry.get(this.getConnectId())): void {
        const target = this as unknown as { iconPath?: unknown; description?: string; tooltip?: unknown };
        if (!this.badgeBase) {
            this.badgeBase = { description: String(target.description ?? ""), iconPath: target.iconPath };
        }
        const base = this.badgeBase.description;
        if (snapshot.state === "connecting") {
            target.iconPath = new vscode.ThemeIcon("loading~spin");
            target.description = `${base} connecting…`.trim();
            target.tooltip = `${this.label || ""}: connecting`;
            return;
        }
        if (snapshot.state === "offline") {
            target.iconPath = new vscode.ThemeIcon("debug-disconnect", new vscode.ThemeColor("problemsErrorIcon.foreground"));
            target.description = `${base} offline`.trim();
            target.tooltip = `${this.label || ""}: unreachable\n${snapshot.lastError || "no answer"}\n\nClick to try again.`;
            return;
        }
        target.iconPath = this.badgeBase.iconPath;
        target.description = base;
        target.tooltip = undefined;
    }

    public async refresh() {
        await this.getChildren(true)
        this.provider?.reload(this)
    }

    /**
     * The one way a connection may be written to the state: credentials go to the
     * keychain and the returned copy carries only the rest. Any other write path
     * would put passwords back into the state file.
     */
    public static async serializeConnection(node: Node): Promise<Record<string, unknown>> {
        const stored = await SecretStore.save(node);
        const serialized = NodeUtil.removeParent(node);
        if (stored) {
            SecretStore.strip(serialized);
        }
        return serialized as unknown as Record<string, unknown>;
    }

    public async indent(command: IndentCommand) {

        try {
            const connectionKey = getKey(command.connectionKey || this.connectionKey);
            const connections = GlobalState.get<{ [key: string]: Node }>(connectionKey, {});
            const key = this.key

            switch (command.command) {
                case CommandKey.add:
                case CommandKey.update: {
                    // credentials go to the keychain; the memento keeps only the rest.
                    // If the keychain refuses the write the plaintext stays, because
                    // losing a password is worse than storing it the old way.
                    // the stored copy is a node without its parent, provider and credentials
                    connections[key] = await Node.serializeConnection(this) as unknown as Node;
                    if (command.command === CommandKey.update) {
                        ConnectionManager.removeConnection(key)
                    }
                    break;
                }
                case CommandKey.delete:
                    ConnectionManager.removeConnection(key)
                    delete connections[key]
                    await SecretStore.forget(key)
                default:
                    break;
            }

            await GlobalState.update(connectionKey, connections);

            if (command.refresh !== false) {
                // required here, not at the top: the provider builds the tree nodes, and
                // importing it from this module closed a cycle that left Node undefined
                // for the first file tree class that loaded
                const provider = require("@/provider/treeDataProvider") as typeof import("@/provider/treeDataProvider");
                provider.DbTreeDataProvider.refresh();
            }
        } catch (error) {
            Console.log(error)
        }

    }

    public getChildCache<T extends Node>(): T[] {
        return DatabaseCache.getChildCache(this.uid)
    }

    public setChildCache(childs: Node[]) {
        DatabaseCache.setChildCache(this.uid, childs)
    }

    public static nodeCache: Record<string, Node> = {};
    public cacheSelf() {
        if (this.contextValue == ModelType.CONNECTION || this.contextValue == ModelType.ES_CONNECTION || this.contextValue == ModelType.KAFKA_CONNECTION || this.contextValue == ModelType.RABBITMQ_CONNECTION || this.contextValue == ModelType.S3_CONNECTION || this.contextValue == ModelType.NEO4J_CONNECTION || this.contextValue == ModelType.ZOOKEEPER_CONNECTION) {
            Node.nodeCache[`${this.getConnectId()}`] = this;
        } else if (this.contextValue == ModelType.SCHEMA) {
            Node.nodeCache[`${this.getConnectId({ withSchema: true })}`] = this;
        } else {
            Node.nodeCache[`${this.uid}`] = this;
        }
    }
    /**
     * This node, or the nearest ancestor, whose contextValue is `contextValue`.
     * A tree row asks its way up to the connection it belongs to.
     */
    public connectionNodeOf(contextValue: string): Node {
        if (this.contextValue == contextValue || !this.parent) {
            return this;
        }
        let node: Node = this.parent;
        while (node.parent && node.contextValue != contextValue) {
            node = node.parent;
        }
        return node;
    }

    public getCache(): Node | undefined {
        if (this.schema) {
            return Node.nodeCache[`${this.getConnectId({ withSchema: true })}`]
        }
        return Node.nodeCache[`${this.getConnectId()}`]
    }

    public getByRegion<T extends Node>(region?: string): T | undefined {
        if (!region) {
            return Node.nodeCache[`${this.getConnectId({ withSchema: true })}`] as T | undefined
        }
        return Node.nodeCache[`${this.getConnectId({ withSchema: true })}#${region}`] as T | undefined
    }

    public getChildren(isRresh?: boolean): Node[] | Promise<Node[]> {
        return []
    }

    public initUid() {
        if (this.uid) return;
        if (this.contextValue == ModelType.CONNECTION || this.contextValue == ModelType.CATALOG || this.contextValue == ModelType.KAFKA_CONNECTION || this.contextValue == ModelType.RABBITMQ_CONNECTION || this.contextValue == ModelType.S3_CONNECTION || this.contextValue == ModelType.NEO4J_CONNECTION || this.contextValue == ModelType.ZOOKEEPER_CONNECTION) {
            this.uid = this.getConnectId();
        } else if (this.contextValue == ModelType.SCHEMA || this.contextValue == ModelType.REDIS_CONNECTION) {
            this.uid = `${this.getConnectId({ withSchema: true })}`;
        } else {
            this.uid = `${this.getConnectId({ withSchema: true })}#${this.label}`;
        }
    }

    public isActive(cur: Node) {
        return cur && cur.getConnectId() == this.getConnectId();
    }

    public getConnectId(opt?: SwitchOpt): string {

        let uid = (this.usingSSH && this.ssh) ? `${this.ssh.host}@${this.ssh.port}` : `${this.host}@${this.instanceName ? this.instanceName : this.port}`;
        uid = `${this.key}@@${uid}`

        const database = this.database;
        if (database && this?.contextValue != ModelType.CONNECTION) {
            uid = `${uid}@${database}`;
        }

        const schema = opt?.schema || this.schema;
        if (opt?.withSchema && schema) {
            uid = `${uid}@${schema}`
        }

        return uid.replace(/[:*?"<>]*/g, "");
    }

    public getHost(): string { return this.usingSSH && this.ssh ? this.ssh.host : this.host }
    public getPort(): number { return this.usingSSH && this.ssh ? this.ssh.port : this.port }
    public getUser(): string { return this.usingSSH && this.ssh ? this.ssh.username : this.user }

    public async execute<T>(sql: string, sessionId?: string): Promise<T> {
        return (await QueryUnit.queryPromise<T>(await ConnectionManager.getConnection(this, { sessionId }), sql)).rows
    }

    public async getConnection() {
        return ConnectionManager.getConnection(this)
    }

    public wrap(origin: string) {
        return Util.wrap(origin, this.dbType)
    }

    public openTerminal() {
        let command: string;
        if (this.dbType == DatabaseType.MYSQL) {
            this.checkCommand('mysql');
            command = `mysql -u ${this.user} -p${this.password} -h ${this.host} -P ${this.port} \n`;
        } else if (this.dbType == DatabaseType.PG) {
            this.checkCommand('psql');
            let prefix = platform() == 'win32' ? 'set' : 'export';
            command = `${prefix} "PGPASSWORD=${this.password}" && psql -U ${this.user} -h ${this.host} -p ${this.port} -d ${this.database} \n`;
        } else if (this.dbType == DatabaseType.REDIS) {
            this.checkCommand('redis-cli');
            command = `redis-cli -h ${this.host} -p ${this.port} \n`;
        } else if (this.dbType == DatabaseType.MONGO_DB) {
            this.checkCommand('mongo');
            command = `mongo --host ${this.host} --port ${this.port} ${this.user && this.password ? ` -u ${this.user} -p ${this.password}` : ''} \n`;
        } else if (this.dbType == DatabaseType.SQLITE) {
            // the connector itself needs no binary, but the terminal action opens the CLI
            this.checkCommand('sqlite3');
            command = `sqlite3 ${this.dbPath} \n`;
        } else {
            vscode.window.showErrorMessage(vscode.l10n.t(`Database type {0} not support open terminal.`, String(this.dbType)))
            return;
        }
        const terminal = vscode.window.createTerminal(String(this.dbType))
        terminal.sendText(command)
        terminal.show()
    }

    checkCommand(command: string) {
        if (!commandExistsSync(command)) {
            const errText = vscode.l10n.t(`Command {0} not exists in path!`, command);
            const error = new Error(errText);
            // Already surfaced here; the command wrapper must not repeat it.
            Console.reportError(error);
            throw error;
        }
    }

}
class IndentCommand {
    command!: CommandKey;
    refresh?: boolean;
    connectionKey?: string;
}
export enum CommandKey {
    update, add, delete
}
