import { DatabaseType } from "@/common/constants";
import { Node } from "@/model/interface/node";
import { IConnection } from "./connect/connection";
import { CassandraConnection } from "./connect/cassandraConnection";
import { ClickHouseConnection } from "./connect/clickHouseConnection";
import { DuckDBConnection } from "./connect/duckdbConnection";
import { EsConnection } from "./connect/esConnection";
import { FTPConnection } from "./connect/ftpConnection";
import { Neo4jConnection } from "./connect/neo4jConnection";
import { OracleConnection } from "./connect/oracleConnection";
import { PostgreSqlConnection } from "./connect/postgreSqlConnection";
import { RabbitMQConnection } from "./connect/rabbitmqConnection";
import { RedisConnection } from "./connect/redisConnection";
import { S3Connection } from "./connect/s3Connection";
import { SqliteConnection } from "./connect/sqliteConnection";
import { TDengineConnection } from "./connect/tdengineConnection";
import { MysqlConnection } from "./connect/mysqlConnection";
import { ZooKeeperConnection } from "./connect/zookeeperConnection";
import { EtcdConnection } from "./connect/etcdConnection";
import { SmbConnection } from "./connect/smbConnection";
import { CassandraDialect } from "./dialect/cassandraDialect";
import { ClickHouseDialect } from "./dialect/clickHouseDialect";
import { DuckDBDialect } from "./dialect/duckdbDialect";
import { EsDialect } from "./dialect/esDialect";
import { MongoDialect } from "./dialect/mongoDialect";
import { MssqlDialect } from "./dialect/mssqlDialect";
import { MysqlDialect } from "./dialect/mysqlDialect";
import { OracleDialect } from "./dialect/oracleDialect";
import { PostgreSqlDialect } from "./dialect/postgreSqlDialect";
import { SqlDialect } from "./dialect/sqlDialect";
import { SqliTeDialect } from "./dialect/sqliteDialect";
import { TDengineDialect } from "./dialect/tdengineDialect";
import { DumpService } from "./dump/dumpService";
import { MysqlDumpService } from "./dump/mysqlDumpService";
import { ImportService } from "./import/importService";
import { MysqlImportService } from "./import/mysqlImportService";
import { PostgresqlImportService } from "./import/postgresqlImportService";
import { SqlServerImportService } from "./import/sqlServerImportService";
import { CassandraPageService } from "./page/cassandraPageService";
import { EsPageService } from "./page/esPageService";
import { MongoPageService } from "./page/mongoPageService";
import { MssqlPageService } from "./page/mssqlPageService";
import { MysqlPageService } from "./page/mysqlPageService";
import { OraclePageService } from "./page/oraclePageService";
import { PageService } from "./page/pageService";
import { PostgreSqlPageService } from "./page/postgreSqlPageService";

/**
 * Everything the extension needs to know about one database type, in one record.
 *
 * It used to be spread over six places: a switch in ConnectionManager, four switches in
 * ServiceManager, an if/else chain for the icon, and the webview's own two tables. Adding
 * a type meant finding all of them, and removing one meant finding them again -- the
 * removal of five types touched 130 files and still left a dead branch behind.
 */
export interface DatabaseDescriptor {
    /** Shown in messages and logs. */
    label: string;
    /** Brand icon under resources/, when there is one. */
    icon?: string;
    /** Fallback when the brand icon is missing. */
    themeIcon?: string;
    /** Built lazily: three connectors are heavy enough to be worth a dynamic import. */
    connector: (node: Node) => IConnection | Promise<IConnection>;
    dialect: () => SqlDialect;
    page: () => PageService;
    dump: () => DumpService;
    import: () => ImportService;
}

const mysql = {
    dialect: () => new MysqlDialect(),
    page: () => new MysqlPageService(),
    dump: () => new MysqlDumpService(),
    import: () => new MysqlImportService(),
};

const postgres = {
    dialect: () => new PostgreSqlDialect(),
    page: () => new PostgreSqlPageService(),
    dump: () => new DumpService(),
    import: () => new PostgresqlImportService(),
};

/** The two classes ServiceManager defined inline for the types it did not special-case. */
class GenericImportService extends ImportService { }

/**
 * What a type that is not special-cased gets: the MySQL import and a plain dump. These are
 * the fallbacks the old switches ended with, kept as they were -- a type whose tree never
 * offers import is not made better by pointing it at a different service.
 */
const defaults = {
    dump: () => new DumpService(),
    import: () => new MysqlImportService(),
};

export const databaseDescriptors: Record<string, DatabaseDescriptor> = {
    [DatabaseType.MYSQL]: {
        label: "MySQL",
        connector: (node) => new MysqlConnection(node),
        ...mysql,
    },
    [DatabaseType.PG]: {
        label: "PostgreSQL",
        icon: "icon/pg_server.svg",
        connector: (node) => new PostgreSqlConnection(node),
        ...postgres,
    },
    [DatabaseType.MSSQL]: {
        label: "SQL Server",
        icon: "icon/mssql_server.png",
        connector: async (node) => {
            const { MSSqlConnnection } = await import("./connect/mssqlConnection");
            return new MSSqlConnnection(node);
        },
        dialect: () => new MssqlDialect(),
        page: () => new MssqlPageService(),
        dump: () => new DumpService(),
        import: () => new SqlServerImportService(),
    },
    [DatabaseType.ORACLE]: {
        label: "Oracle",
        themeIcon: "database",
        connector: (node) => new OracleConnection(node),
        dialect: () => new OracleDialect(),
        page: () => new OraclePageService(),
        dump: () => new DumpService(),
        import: () => new GenericImportService(),
    },
    [DatabaseType.SQLITE]: {
        label: "SQLite",
        icon: "icon/sqlite-icon.svg",
        connector: (node) => new SqliteConnection(node),
        dialect: () => new SqliTeDialect(),
        page: () => new MysqlPageService(),
        ...defaults,
    },
    [DatabaseType.DUCKDB]: {
        label: "DuckDB",
        icon: "icon/duckdb.svg",
        connector: (node) => new DuckDBConnection(node),
        dialect: () => new DuckDBDialect(),
        page: () => new PostgreSqlPageService(),
        ...defaults,
    },
    [DatabaseType.CLICKHOUSE]: {
        label: "ClickHouse",
        icon: "icon/clickhouse.svg",
        connector: (node) => new ClickHouseConnection(node),
        dialect: () => new ClickHouseDialect(),
        page: () => new PostgreSqlPageService(),
        ...defaults,
    },
    [DatabaseType.TDENGINE]: {
        label: "TDengine",
        icon: "icon/tdengine.svg",
        connector: (node) => new TDengineConnection(node),
        dialect: () => new TDengineDialect(),
        page: () => new PostgreSqlPageService(),
        dump: () => new DumpService(),
        import: () => new GenericImportService(),
    },
    [DatabaseType.MONGO_DB]: {
        label: "MongoDB",
        icon: "icon/mongodb-icon.svg",
        connector: async (node) => {
            const { MongoConnection } = await import("./connect/mongoConnection");
            return new MongoConnection(node);
        },
        dialect: () => new MongoDialect(),
        page: () => new MongoPageService(),
        ...defaults,
    },
    [DatabaseType.CASSANDRA]: {
        label: "Cassandra",
        icon: "icon/cassandra.svg",
        connector: (node) => new CassandraConnection(node),
        dialect: () => new CassandraDialect(),
        page: () => new CassandraPageService(),
        ...defaults,
    },
    [DatabaseType.ES]: {
        label: "Elasticsearch",
        connector: (node) => new EsConnection(node),
        dialect: () => new EsDialect(),
        page: () => new EsPageService(),
        ...defaults,
    },
    [DatabaseType.REDIS]: {
        label: "Redis",
        connector: (node) => new RedisConnection(node),
        dialect: () => new MysqlDialect(),
        page: () => new MysqlPageService(),
        ...defaults,
    },
    [DatabaseType.KAFKA]: {
        label: "Kafka",
        connector: async (node) => {
            const { KafkaConnection } = await import("./connect/kafkaConnection");
            return new KafkaConnection(node);
        },
        dialect: () => new MysqlDialect(),
        page: () => new MysqlPageService(),
        ...defaults,
    },
    [DatabaseType.RABBITMQ]: {
        label: "RabbitMQ",
        connector: (node) => new RabbitMQConnection(node),
        dialect: () => new MysqlDialect(),
        page: () => new MysqlPageService(),
        ...defaults,
    },
    [DatabaseType.S3]: {
        label: "S3",
        connector: (node) => new S3Connection(node),
        dialect: () => new MysqlDialect(),
        page: () => new MysqlPageService(),
        ...defaults,
    },
    [DatabaseType.NEO4J]: {
        label: "Neo4j",
        connector: (node) => new Neo4jConnection(node),
        dialect: () => new MysqlDialect(),
        page: () => new MysqlPageService(),
        ...defaults,
    },
    [DatabaseType.ZOOKEEPER]: {
        label: "ZooKeeper",
        connector: (node) => new ZooKeeperConnection(node),
        dialect: () => new MysqlDialect(),
        page: () => new MysqlPageService(),
        ...defaults,
    },
    [DatabaseType.ETCD]: {
        label: "etcd",
        icon: "icon/etcd.svg",
        connector: (node) => new EtcdConnection(node),
        dialect: () => new MysqlDialect(),
        page: () => new MysqlPageService(),
        ...defaults,
    },
    [DatabaseType.SMB]: {
        label: "SMB",
        icon: "icon/smb.svg",
        connector: (node) => new SmbConnection(node),
        dialect: () => new MysqlDialect(),
        page: () => new MysqlPageService(),
        ...defaults,
    },
    [DatabaseType.SSH]: {
        label: "SSH",
        connector: () => {
            // an SSH host is a tunnel, not a database: there is nothing to query
            throw new Error("SSH is not a database connection.");
        },
        dialect: () => new MysqlDialect(),
        page: () => new MysqlPageService(),
        ...defaults,
    },
    [DatabaseType.FTP]: {
        label: "FTP",
        connector: (node) => new FTPConnection(node),
        dialect: () => new MysqlDialect(),
        page: () => new MysqlPageService(),
        ...defaults,
    },
};

/**
 * An unknown or missing type is MySQL, which is what every switch here defaulted to and
 * what a node saved without a type has always been treated as.
 */
export function descriptorOf(dbType?: string): DatabaseDescriptor {
    return databaseDescriptors[dbType || ""] || databaseDescriptors[DatabaseType.MYSQL];
}

export function createConnection(node: Node): IConnection | Promise<IConnection> {
    return descriptorOf(node.dbType).connector(node);
}

export function hasDescriptor(dbType?: string): boolean {
    return !!dbType && !!databaseDescriptors[dbType];
}
