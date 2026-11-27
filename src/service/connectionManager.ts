import * as path from "path";
import * as vscode from "vscode";
import { Global } from "../common/global";
import { Node } from "../model/interface/node";
import { QueryUnit } from "./queryUnit";
import { SSHConfig } from "../model/interface/sshConfig";
import { DatabaseCache } from "./common/databaseCache";
import { NodeUtil } from "../model/nodeUtil";
import { SSHTunnelService } from "./tunnel/sshTunnelService";
import { DbTreeDataProvider } from "../provider/treeDataProvider";
import { IConnection } from "./connect/connection";
import { DatabaseType } from "@/common/constants";
import { EsConnection } from "./connect/esConnection";
import { MysqlConnection } from "./connect/mysqlConnection";
import { OracleConnection } from "./connect/oracleConnection";
import { PostgreSqlConnection } from "./connect/postgreSqlConnection";
import { RedshiftConnection } from "./connect/redshiftConnection";
import { SnowflakeConnection } from "./connect/snowflakeConnection";
import { RedisConnection } from "./connect/redisConnection";
import { FTPConnection } from "./connect/ftpConnection";
import { SqliteConnection } from "./connect/sqliteConnection";
import { Console } from "@/common/Console";
import { KingbaseConnection } from "./connect/kingbaseConnection";
import { ClickHouseConnection } from "./connect/clickHouseConnection";
import { DorisConnection } from "./connect/dorisConnection";
import { TDengineConnection } from "./connect/tdengineConnection";
import { DuckDBConnection } from "./connect/duckdbConnection";
import { RabbitMQConnection } from "./connect/rabbitmqConnection";
import { S3Connection } from "./connect/s3Connection";
import { Neo4jConnection } from "./connect/neo4jConnection";
import { ZooKeeperConnection } from "./connect/zookeeperConnection";
import { CassandraConnection } from "./connect/cassandraConnection";

interface ConnectionWrapper {
    connection: IConnection;
    ssh: SSHConfig;
    schema?: string
}

interface GetRequest {
    retryCount?: number;
    sessionId?: string;
}

export class ConnectionManager {

    public static activeNode: Node;
    private static alivedConnection: { [key: string]: ConnectionWrapper | null } = {};
    private static tunnelService = new SSHTunnelService();

    public static tryGetConnection(): Node {

        return this.getByActiveFile() || this.activeNode;
    }

    public static getActiveConnectByKey(key: string): ConnectionWrapper {
        // null marks a connection that was already ended; tunnel callers only use live keys.
        return this.alivedConnection[key] as ConnectionWrapper
    }

    public static removeConnection(uid: string) {

        try {
            const lcp = this.activeNode;
            if (lcp?.getConnectId() == uid) {
                // The static property is removed, not merely cleared; the declared type stays non-optional for callers.
                delete (ConnectionManager as { activeNode?: Node }).activeNode
            }
            const activeConnect = this.alivedConnection[uid];
            if (activeConnect) {
                this.end(uid, activeConnect)
            }
            DatabaseCache.clearDatabaseCache(uid)
        } catch (error) {
            Console.log(error)
        }

    }

    public static changeActive(connectionNode: Node) {
        this.activeNode = connectionNode;
        Global.updateStatusBarItems(connectionNode);
        // No tree refresh here. This runs whenever the active editor changes, and opening a
        // generated statement - an ALTER template from a column click, for one - switches the
        // editor. The tree then rebuilt every open branch for nothing, which on screen is the
        // tree collapsing and coming back. Only a change to the connections themselves
        // (Node.indent) has to refresh it.
    }

    public static getConnection(connectionNode: Node, getRequest: GetRequest = { retryCount: 1 }): Promise<IConnection> {
        if (!connectionNode) {
            throw new Error(vscode.l10n.t("Connection is dead!"))
        }
        Console.debug(`get connection ${connectionNode.getConnectId()}`)
        return new Promise((resolve, reject) => {
            void (async () => {

                NodeUtil.of(connectionNode)
                if (!getRequest.retryCount) getRequest.retryCount = 1;
                const key = getRequest.sessionId || connectionNode.getConnectId();
                const connection = this.alivedConnection[key];
                void DbTreeDataProvider.markUsed(connectionNode);
                Console.info(`connect ${connectionNode.dbType} ${connectionNode.host || connectionNode.dbPath || ""}${connectionNode.port ? ":" + connectionNode.port : ""}${connectionNode.usingSSH ? " over ssh" : ""}`);
                if (connection) {
                    if (connection.connection.isAlive()) {
                        if (connection.schema != connectionNode.schema) {
                            const sql = connectionNode?.dialect?.pingDataBase(connectionNode.schema);
                            try {
                                if (sql) {
                                    await QueryUnit.queryPromise(connection.connection, sql, false)
                                }
                                connection.schema = connectionNode.schema
                                resolve(connection.connection);
                                return;
                            } catch (err) {
                                ConnectionManager.end(key, connection);
                            }
                        } else {
                            resolve(connection.connection);
                            return;
                        }
                    }
                }

                const ssh = connectionNode.ssh;
                let connectOption: Node | null = connectionNode;
                if (connectOption.usingSSH) {
                    connectOption = await this.tunnelService.createTunnel(connectOption, (err) => {
                        reject(err?.message || err?.errno);
                        if (err.errno == 'EADDRINUSE') { return; }
                        this.alivedConnection[key] = null
                    })
                    if (!connectOption) {
                        reject(vscode.l10n.t("create ssh tunnel fail!"));
                        return;
                    }
                }
                const newConnection = await this.create(connectOption);

                // ssh is only set for tunnel connections; getActiveConnectByKey is only used for those.
                this.alivedConnection[key] = { connection: newConnection, ssh: ssh as SSHConfig };
                newConnection.connect(async (err: Error | null) => {
                    if (err) {
                        this.end(key, this.alivedConnection[key])
                        reject(err)
                    } else {
                        try {
                            if (connectionNode?.dialect) {
                                const sql = connectionNode?.dialect?.pingDataBase(connectionNode.schema);
                                if (connectionNode.schema && sql) {
                                    await QueryUnit.queryPromise(newConnection, sql, false)
                                }
                            }
                        } catch (error) {
                            Console.log(err)
                        }
                        resolve(newConnection);
                    }
                });
            })().catch(reject);
        });

    }

    private static async create(opt: Node): Promise<IConnection> {
        switch (opt.dbType) {
            case DatabaseType.MYSQL:
                return new MysqlConnection(opt)
            case DatabaseType.MSSQL: {
                const { MSSqlConnnection } = await import("./connect/mssqlConnection");
                return new MSSqlConnnection(opt)
            }
            case DatabaseType.PG:
                return new PostgreSqlConnection(opt)
            case DatabaseType.REDSHIFT:
                return new RedshiftConnection(opt)
            case DatabaseType.SNOWFLAKE:
                return new SnowflakeConnection(opt)
            case DatabaseType.KINGBASE:
                return new KingbaseConnection(opt)
            case DatabaseType.DAMENG: {
                const { DamengConnection } = await import("./connect/damengConnection");
                return new DamengConnection(opt)
            }
            case DatabaseType.ORACLE:
                return new OracleConnection(opt);
            case DatabaseType.SQLITE:
                return new SqliteConnection(opt);
            case DatabaseType.CLICKHOUSE:
                return new ClickHouseConnection(opt);
            case DatabaseType.DORIS:
                return new DorisConnection(opt);
            case DatabaseType.TDENGINE:
                return new TDengineConnection(opt);
            case DatabaseType.DUCKDB:
                return new DuckDBConnection(opt);
            case DatabaseType.ES:
                return new EsConnection(opt);
            case DatabaseType.MONGO_DB: {
                const { MongoConnection } = await import("./connect/mongoConnection");
                return new MongoConnection(opt);
            }
            case DatabaseType.CASSANDRA:
                return new CassandraConnection(opt);
            case DatabaseType.REDIS:
                return new RedisConnection(opt);
            case DatabaseType.KAFKA: {
                const { KafkaConnection } = await import("./connect/kafkaConnection");
                return new KafkaConnection(opt);
            }
            case DatabaseType.RABBITMQ:
                return new RabbitMQConnection(opt);
            case DatabaseType.S3:
                return new S3Connection(opt);
            case DatabaseType.NEO4J:
                return new Neo4jConnection(opt);
            case DatabaseType.ZOOKEEPER:
                return new ZooKeeperConnection(opt);
            case DatabaseType.FTP:
                return new FTPConnection(opt);
            default:
                // Log the type only: opt is the full node, so stringifying it wrote
                // the password, SSH credentials and access keys into the output
                // channel -- which Console.log also reveals, and which users paste
                // into bug reports.
                Console.log(`create connection failed: unsupported dbType ${opt?.dbType}`)
                throw new Error(vscode.l10n.t('no dbType'))
        }
    }

    private static end(key: string, connection: ConnectionWrapper | null) {
        this.alivedConnection[key] = null
        try {
            this.tunnelService.closeTunnel(key)
            connection?.connection.end();
        } catch (error) {
            // best effort: a half-dead connection must not block the removal
        }
    }

    public static getByActiveFile(): Node | null {
        if (vscode.window.activeTextEditor) {
            const fileName = vscode.window.activeTextEditor.document.fileName;
            if (fileName.includes('jry.dbclient')) {
                const queryName = path.basename(path.resolve(fileName, '..'))
                const [host, port, database, schema] = queryName
                    .replace(/^.*@@/, '') // new connection id
                    .replace(/#.+$/, '').split('@')
                if (host != null) {
                    const node = NodeUtil.of({ key: queryName.split('@@')[0], host, port: parseInt(port), database, schema });
                    const cache = node.getCache();
                    if (cache) {
                        return cache;
                    }
                }
            }
        }
        return null;
    }

}
