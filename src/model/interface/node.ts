import { ProfileLifecycle } from "@/service/profileLifecycle";
import { Console } from "@/common/Console"

import { randomUUID } from "crypto"
import { CacheKey, DatabaseType, ModelType, isConnectionContext } from "@/common/constants"
import { GlobalState } from "@/common/state"
import { Util } from "@/common/util"
import { DbTreeDataProvider } from "@/provider/treeDataProvider"
import { ConnectionManager } from "@/service/connectionManager"
import { SecretStore } from "@/service/secretStore"
import { SqlDialect } from "@/service/dialect/sqlDialect"
import { queryFolderId, sessionKey, targetId } from "@/service/sessionKey"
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

export type CredentialIntent = "preserve" | "replace" | "clear";

interface SwitchOpt {
    profile?: boolean;
    withSchema?: boolean;
    schema?: string;
}

export interface ProfileRevision {
    key: string;
    version: number;
    metadata?: string;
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
    /** With TLS enabled, only an explicit false disables server certificate verification. */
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
    public esToken?: string;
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
    public srv?: boolean;
    public useConnectionString?: boolean;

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
        this.srv = source.srv
        this.useConnectionString = source.useConnectionString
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
        ProfileLifecycle.generation(this, source);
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
        this.key = randomUUID();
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
    public static async serializeConnection(node: Node, intent: CredentialIntent,
        commit?: (record: Record<string, unknown>) => Promise<void>): Promise<Record<string, unknown>> {
        if (NodeUtil.hasUnsafeEndpoint(node)) throw new Error(vscode.l10n.t("Remove credentials from endpoint URLs in Edit Connection and use the authentication fields."));
        const record = NodeUtil.publicConnection(node);
        switch (intent) {
            case "preserve": await commit?.(record); break;
            case "replace":
            case "clear": await SecretStore.save(node, intent, commit && (() => commit(record))); break;
            default: throw SecretStore.unavailable();
        }
        return record;
    }

    /** An older 3.x build may have stored the only copy here. A metadata edit
     * cannot discard it, even though the export must hide it. */
    public static requireProtected(previous: Node, edited?: Node): void {
        if (NodeUtil.hasUnsafeEndpoint(previous, edited)) throw new Error(vscode.l10n.t("Remove credentials from endpoint URLs in Edit Connection and use the authentication fields."));
        if (!SecretStore.isEmpty(SecretStore.extract(previous))) {
            throw new Error(vscode.l10n.t("This profile contains unprotected credentials. Open Edit Connection, verify the credentials and save again."));
        }
    }

    /** Only a change to what the connector uses invalidates open sessions.
     * Compare before serialization moves passwords into SecretStorage. */
    public static async changed(previous: Node, next: Node, intent: CredentialIntent): Promise<boolean> {
        const fields: Array<keyof Node> = [
            "dbType", "host", "port", "user", "database", "schema", "dbPath", "instanceName",
            "domain", "authType", "scheme", "encrypt", "useSSL", "sslVerify", "caPath",
            "clientCertPath", "clientKeyPath", "usingSSH", "timezone", "encoding", "esAuth",
            "brokers", "clientId", "kafkaAuth", "vhost", "managementPort", "managementUrl", "managementUseSSL",
            "region", "endpoint", "accessKeyId", "bucket", "forcePathStyle", "zookeeperAuthScheme",
            "localDataCenter", "useConnectionString", "redisMode", "sentinelMaster", "sentinels", "replicaSet",
        ];
        const oldRecord = NodeUtil.publicConnection(previous);
        const newRecord = NodeUtil.publicConnection(next);
        if (fields.some(key => (oldRecord[key] ?? "") !== (newRecord[key] ?? ""))) return true;
        if (next.usingSSH || next.dbType === DatabaseType.SSH) {
            const ssh = (config?: SSHConfig) => JSON.stringify([config?.host, config?.port, config?.username,
                config?.type, config?.privateKeyPath, config?.privateKey, config?.algorithms?.cipher ?? []]);
            if (ssh(previous.ssh) !== ssh(next.ssh)) return true;
        }
        if (intent === "preserve") return false;
        if (intent === "clear") return true;
        const before = await SecretStore.load(next.key) ?? SecretStore.extract(previous);
        const after = SecretStore.extract(next);
        return (Object.keys(after) as Array<keyof typeof after>).some(key => before[key] !== after[key]);
    }

    // A metadata rename must stale other editors without invalidating live
    // SQL tabs. Usage and pins are independent patches, never form fields.
    private static readonly revisions = new WeakMap<Node, ProfileRevision>();

    public static revision(node: Node): ProfileRevision {
        return this.revisions.get(node) ?? {
            key: node.key,
            version: ProfileLifecycle.generation(node),
            metadata: this.metadata(GlobalState.get<Record<string, Node>>(node.connectionKey || CacheKey.DATBASE_CONECTIONS, {})[node.key]),
        };
    }

    public static track(node: Node, record: Node): void {
        this.revisions.set(node, { key: node.key, version: ProfileLifecycle.version(node.key), metadata: this.metadata(record) });
    }

    private static metadata(record?: Node): string | undefined {
        if (!record) return undefined;
        const data = NodeUtil.publicConnection(record);
        delete data.lastUsedAt;
        delete data.pinedTables;
        delete data.pinedTablesMap;
        return JSON.stringify(data);
    }

    public static checkRevision(expected: ProfileRevision, key: string, stored?: Node): void {
        if (key !== expected.key || expected.version !== ProfileLifecycle.version(key) || expected.metadata !== this.metadata(stored)) {
            throw GlobalState.staleProfile();
        }
    }

    public async indent(command: IndentCommand): Promise<void> {
        const connectionKey = command.connectionKey || this.connectionKey || CacheKey.DATBASE_CONECTIONS;
        const key = this.key;
        const remove = command.command === CommandKey.delete;
        const adding = command.command === CommandKey.add;
        const intent = command.intent ?? (adding && !SecretStore.isEmpty(SecretStore.extract(this)) ? "replace" : "preserve");
        const expected = command.revision ?? Node.revisions.get(this);
        const version = expected?.version ?? ProfileLifecycle.generation(this);
        if (!key || key in Object.prototype) throw GlobalState.staleProfile();
        if (NodeUtil.hasUnsafeEndpoint(this) && !remove && !command.toggle) {
            throw new Error(vscode.l10n.t("Remove credentials from endpoint URLs in Edit Connection and use the authentication fields."));
        }
        // Capture the submitted values before yielding. Tree objects can be
        // edited again while a previous save is still awaiting storage.
        const submitted = { ...NodeUtil.publicConnection(this), key } as Node;
        for (const field of ["password", "esToken", "secretAccessKey", "sessionToken", "connectionUrl"] as const) {
            submitted[field] = this[field];
        }
        if (submitted.ssh) {
            submitted.ssh.password = this.ssh?.password;
            submitted.ssh.passphrase = this.ssh?.passphrase;
        }

        await GlobalState.withProfiles(async () => {
            const connections = GlobalState.get<Record<string, Node>>(connectionKey, {});
            const previous = connections[key];
            const check = () => {
                if (ProfileLifecycle.version(key) !== version || command.current?.() === false) throw GlobalState.staleProfile();
            };
            check();
            if (adding ? previous : !previous) throw GlobalState.staleProfile();
            if (expected && !command.toggle) Node.checkRevision(expected, key, previous);
            if (previous && !remove && intent === "preserve") Node.requireProtected(previous, command.toggle ? undefined : submitted);
            const next = command.toggle ? { ...previous, disable: submitted.disable } as Node : submitted;
            if (previous && !command.toggle) {
                next.lastUsedAt = previous.lastUsedAt;
                next.pinedTablesMap = previous.pinedTablesMap;
                next.pinedTables = previous.pinedTables;
            }
            const invalidate = remove || (next.disable && !previous?.disable) || (previous && await Node.changed(previous, next, intent));
            check();

            const persist = async () => {
                const updated = { ...connections };
                const commit = () => GlobalState.saveProfiles(connectionKey, connections, updated, check);
                if (remove) {
                    delete updated[key];
                    await SecretStore.forget(key, commit);
                } else {
                    await Node.serializeConnection(next, intent, record => {
                        updated[key] = record as unknown as Node;
                        return commit();
                    });
                }
                if (invalidate) ConnectionManager.closeProfile(key);
                // A toggle patches only disable. The retained node still has
                // its original name and tags if another editor changed them.
                if (!remove && (!command.toggle || expected?.metadata === Node.metadata(previous))) {
                    Node.track(this, updated[key]);
                }
            };
            if (invalidate) await ProfileLifecycle.duringChange(key, persist);
            else await persist();
        });

        if (command.refresh !== false) DbTreeDataProvider.refresh();
    }

    /** Quick-pick callbacks do not await the deletion promise. */
    protected deleteProfile(): void {
        this.indent({ command: CommandKey.delete }).catch(error => Console.reportError(error));
    }

    /** Unlike uid (a public tree key), a cache key keeps the target tuple,
     * generation, type and object name separate. */
    public cacheId(): string {
        const context = this.contextValue;
        if (Node.isConnectionContext(context) || context === ModelType.SCHEMA || context === ModelType.CATALOG) {
            return targetId(this, context);
        }
        return targetId(this, JSON.stringify([context, this.label]));
    }

    public getChildCache<T extends Node>(): T[] {
        return DatabaseCache.getChildCache(this);
    }

    public setChildCache(childs: Node[]) {
        if (ProfileLifecycle.canExecute(this)) DatabaseCache.setChildCache(this, childs);
    }

    public static readonly nodeCache = ProfileLifecycle.nodes;
    public cacheSelf() {
        if (!ProfileLifecycle.canExecute(this)) return;
        Node.nodeCache[this.cacheId()] = this;
        if (this.contextValue === ModelType.SCHEMA || this.contextValue === ModelType.CATALOG ||
            this.contextValue === ModelType.CONNECTION || this.contextValue === ModelType.ES_CONNECTION) {
            ProfileLifecycle.queryTargets.set(queryFolderId(this), this);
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
        if (this.schema) return this.getSchemaCache(this.schema);
        return Node.nodeCache[targetId(this, ModelType.CATALOG)] ?? Node.nodeCache[targetId(this, ModelType.CONNECTION)];
    }

    public getSchemaCache(schema: string): Node | undefined {
        if (!ProfileLifecycle.canExecute(this)) return;
        return Node.nodeCache[targetId(this, ModelType.SCHEMA, schema)];
    }

    public getByRegion<T extends Node>(region?: string): T | undefined {
        if (!region) return this.getCache() as T | undefined;
        return Node.nodeCache[targetId(this, JSON.stringify([ModelType.TABLE, region]))] as T | undefined;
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
        if (database && !opt?.profile && this?.contextValue != ModelType.CONNECTION) {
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
        const connection = await ConnectionManager.getConnection(this, { sessionId });
        const result = await QueryUnit.queryPromise<T>(connection, sql, true, undefined, { connectionKey: sessionId ?? sessionKey(this) });
        if (!ProfileLifecycle.canExecute(this)) throw new Error(vscode.l10n.t("Connection is dead!"));
        return result.rows;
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
            vscode.window.showErrorMessage(vscode.l10n.t(`Cannot open a terminal for database type {0}.`, String(this.dbType)))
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
    intent?: CredentialIntent;
    revision?: ProfileRevision;
    current?: () => boolean;
    toggle?: boolean;
    refresh?: boolean;
    connectionKey?: string;
}
export enum CommandKey {
    update, add, delete
}
