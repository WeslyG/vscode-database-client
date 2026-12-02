import * as vscode from "vscode";
import * as path from "path";

const extName=require("@/../package.json")

export class Constants {
    public static CONFIG_PREFIX = "dbclient-config"
    public static RES_PATH = path.join(vscode.extensions.getExtension(`${extName.publisher}.${extName.name}`)?.extensionPath || "", "resources");
}

export class Pattern {
    public static TABLE_PATTERN = "\\b(from|join|update|into)\\b\\s*\\[?((\\w|\\.|-|`|\"|')+)\\]?";
    public static DML_PATTERN = "\\b(update|into)\\b\\s*`{0,1}(\\w|\\.|-)+`{0,1}";
    public static MULTI_PATTERN = /\b(TRIGGER|PROCEDURE|FUNCTION)\b/ig
}

export enum CacheKey {
    // sql
    DATBASE_CONECTIONS = "dbclient.connections",
    DATABASE_SATE = "dbclient.database.cache.collapseState",
    // nosql
    COLLAPSE_SATE = "dbclient.redis.cache.collapseState",
    // history
    GLOBAL_HISTORY="dbclient.sql.history"
}

export enum ConfigKey {
    HIGHLIGHT_SQL_BLOCK = "highlightSQLBlock",
    DEFAULT_LIMIT = "defaultSelectLimit",
    PREFER_CONNECTION_NAME = "preferConnectionName",
    DISABLE_SQL_CODELEN = "disableSqlCodeLen",
    LOG_LEVEL = "logLevel",
    /** How long a database request may wait for an answer; 0 means no limit. */
    QUERY_TIMEOUT_MS = "queryTimeoutMs",
}

export enum CodeCommand {
    RecordHistory = "dbclient.history.record",
    Refresh = "dbclient.refresh"
}

export class Cursor {
    public static FIRST_POSITION = new vscode.Position(0, 0);
    public static getRangeStartTo(end: vscode.Position): vscode.Range {
        return new vscode.Range(this.FIRST_POSITION, end);
    }
}

export enum Confirm {
    YES = "YES", NO = "NO"
}

/**
 * Tree items that stand for a connection itself, as opposed to its children.
 *
 * It lives here rather than on Node so that modules which only need to know "is this a
 * connection" (the connection list, for instance) do not have to import the whole node
 * model and create an import cycle.
 */
export function isConnectionContext(contextValue?: string): boolean {
    return contextValue != undefined && CONNECTION_CONTEXTS.indexOf(contextValue) !== -1;
}

/** The file tree connection kinds: FTP, SFTP over SSH, and SMB shares. */
export function isFileTreeContext(contextValue?: string): boolean {
    return contextValue === "ftpConnection" || contextValue === "sshConnection" || contextValue === "smbConnection";
}

const CONNECTION_CONTEXTS: string[] = [
    "connection", "esConnection", "redisConnection", "kafkaConnection",
    "rabbitmqConnection", "s3Connection", "neo4jConnection", "zookeeperConnection",
    "ftpConnection", "sshConnection", "smbConnection",
];

export enum DatabaseType {
    MYSQL = "MySQL", PG = "PostgreSQL", SQLITE = "SQLite",
    MSSQL = "SqlServer", ORACLE = "Oracle", MONGO_DB="MongoDB", CASSANDRA = "Cassandra",
    CLICKHOUSE = "ClickHouse", TDENGINE = "TDengine", DUCKDB = "DuckDB",
    ES = "ElasticSearch", REDIS = "Redis", KAFKA = "Kafka", RABBITMQ = "RabbitMQ", S3 = "S3", NEO4J = "Neo4j", ZOOKEEPER = "ZooKeeper", ETCD = "Etcd", SSH="SSH",FTP="FTP", SMB="SMB"
}

export enum ModelType {
    MONGO_CONNECTION="mongoConnection",MONGO_TABLE="mongoTable",
    /**
     * ftp
     */
     FTP_CONNECTION="ftpConnection", FTP_FOLDER = 'ftpFolder', FTP_FILE = "ftpFile",FTP_Link = "ftpLink",
    /**
     * ssh
     */
    SSH_CONNECTION="sshConnection", FOLDER = 'folder', FILE = "file",Link = "link",
    /**
     * redis
     */
    ETCD_CONNECTION = "etcdConnection", ETCD_KEY = "etcdKey",
    SMB_CONNECTION = "smbConnection", SMB_FOLDER = "smbFolder", SMB_FILE = "smbFile",
    REDIS_CONNECTION = "redisConnection", REDIS_DB = "redisDb", REDIS_FOLDER = "redisFolder", REDIS_KEY = "redisKey", REDIS_MORE = "redisMore",
    /**
     * ElasticSearch
     */
    ES_CONNECTION = "esConnection", ES_INDEX = "esIndex", ES_COLUMN = "esColumn",
    /**
     * Kafka
     */
    KAFKA_CONNECTION = "kafkaConnection", KAFKA_TOPIC_GROUP = "kafkaTopicGroup", KAFKA_TOPIC = "kafkaTopic",
    KAFKA_PARTITION = "kafkaPartition", KAFKA_CONSUMER_GROUP = "kafkaConsumerGroup",
    KAFKA_CONSUMER_GROUP_ITEM = "kafkaConsumerGroupItem",
    /**
     * RabbitMQ
     */
    RABBITMQ_CONNECTION = "rabbitmqConnection", RABBITMQ_QUEUE_GROUP = "rabbitmqQueueGroup",
    RABBITMQ_QUEUE = "rabbitmqQueue", RABBITMQ_EXCHANGE_GROUP = "rabbitmqExchangeGroup",
    RABBITMQ_EXCHANGE = "rabbitmqExchange",
    /**
     * S3 object storage
     */
    S3_CONNECTION = "s3Connection", S3_BUCKET = "s3Bucket",
    S3_FOLDER = "s3Folder", S3_OBJECT = "s3Object",
    /**
     * Neo4j graph database
     */
    NEO4J_CONNECTION = "neo4jConnection", NEO4J_DATABASE_GROUP = "neo4jDatabaseGroup",
    NEO4J_DATABASE = "neo4jDatabase", NEO4J_LABEL_GROUP = "neo4jLabelGroup",
    NEO4J_LABEL = "neo4jLabel", NEO4J_RELATIONSHIP_GROUP = "neo4jRelationshipGroup",
    NEO4J_RELATIONSHIP = "neo4jRelationship",
    /**
     * ZooKeeper service registry
     */
    ZOOKEEPER_CONNECTION = "zookeeperConnection", ZOOKEEPER_ZNODE = "zookeeperZnode",
    /**
     * database
     */
    CONNECTION = "connection",CATALOG = "catalog", SCHEMA = "database", USER_GROUP = "userGroup", USER = "user",
    TABLE = "table", COLUMN = "column", INFO = "info", TABLE_GROUP = "tableGroup",
    VIEW = "view", VIEW_GROUP = "viewGroup",  TRIGGER_GROUP = "triggerGroup", TRIGGER = "trigger",
    PROCEDURE_GROUP = "procedureGroup", PROCEDURE = "procedure", FUNCTION_GROUP = "functionGroup", FUNCTION = "function",
    QUERY_GROUP = "queryGroup", QUERY = "query",
    DIAGRAM_GROUP = "diagramGroup", DIAGRAM = "diagram",
    ROOTGROUP = "root"
}

export enum MessageType {
    DATA = 'DATA',
    DML = 'DML',
    DDL = 'DDL',
    MESSAGE_BLOCK = 'MESSAGE_BLOCK',
    ERROR = "ERROR",
    RUN = "RUN",
    MESSAGE = "MESSAGE",
    NEXT_PAGE = "NEXT_PAGE",
    THEME = "theme"
}

export enum Template {
    table = "sql-template.sql",
    alter = "alter-template.sql"
}


export enum RedisType {
    hash = 'hash', list = 'list', string = 'string', zset = 'zset', set = 'set',
    stream = 'stream'
}
