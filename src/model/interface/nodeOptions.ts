import { DatabaseType } from "@/common/constants";
import { SqlDialect } from "@/service/dialect/sqlDialect";
import { SSHConfig } from "./sshConfig";

/**
 * What each connector actually reads from a connection node.
 *
 * Node carries the settings of every database at once -- fifty optional fields, where
 * `kafkaAuth` sits next to `dbPath` and `zookeeperAuthScheme`. A connector that takes the
 * whole Node can read anything, and a renamed field is only noticed at runtime. These
 * interfaces say what each family needs; Node satisfies all of them, so a connector is
 * still constructed with `new KafkaConnection(node)`.
 *
 * The fields stay flat on Node for now: a saved connection is a serialised Node, and moving
 * them into nested objects would need a migration for every stored connection.
 */

/** The TLS fields, as the connection form writes them. */
export interface TlsNodeOptions {
    useSSL?: boolean;
    sslVerify?: boolean;
    caPath?: string;
    clientCertPath?: string;
    clientKeyPath?: string;
}

/** Everything a host/port/credentials connector needs. */
export interface ConnectionTarget extends TlsNodeOptions {
    /** The database type, which picks the statement syntax when a script is split. */
    dbType?: string;
    host: string;
    port: number;
    user: string;
    password?: string;
    database?: string;
    schema?: string;
    connectTimeout?: number;
    requestTimeout?: number;
    usingSSH?: boolean;
    ssh?: SSHConfig;
    /** Set when an SSH tunnel is in front of the real host. */
    esUrl?: string;
    /** FTP only: the transfer encoding. */
    encoding?: string;
    /** SMB and SqlServer: the authentication domain, empty for a workgroup. */
    domain?: string;
    /** File trees: show dot files. */
    showHidden?: boolean;
}

/** SQL databases: the target plus what the query layer and the tree ask for. */
export interface SqlNodeOptions extends ConnectionTarget {
    dbType?: DatabaseType;
    /** ClickHouse: http or https, when it is not derived from useSSL. */
    scheme?: string;
    dialect?: SqlDialect;
    timezone?: string;
    instanceName?: string;
    domain?: string;
    authType?: string;
    encrypt?: boolean;
    dbPath?: string;
    connectionUrl?: string;
}

/** Kafka: brokers come either as host/port or as a comma separated list. */
export interface KafkaNodeOptions extends ConnectionTarget {
    brokers?: string;
    clientId?: string;
    kafkaAuth?: "none" | "plain" | "scram-sha-256" | "scram-sha-512";
}

/** S3 and MinIO: credentials are keys, and the endpoint may be given in full. */
export interface S3NodeOptions extends TlsNodeOptions {
    host: string;
    port: number;
    region?: string;
    endpoint?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    sessionToken?: string;
    bucket?: string;
    forcePathStyle?: boolean;
}

/** Cassandra and ScyllaDB: the local data centre is required by the driver. */
export interface CassandraNodeOptions extends ConnectionTarget {
    localDataCenter?: string;
}

/** Redis: single node, cluster seed list, or sentinels. */
export interface RedisNodeOptions extends ConnectionTarget {
    redisMode?: string;
    sentinels?: string;
    sentinelMaster?: string;
}

/** MongoDB: a host list joins a replica set, or a full connection string wins. */
export interface MongoNodeOptions extends ConnectionTarget {
    replicaSet?: string;
    connectionUrl?: string;
}

/** Elasticsearch and OpenSearch speak REST, and may be given a URL instead of host:port. */
export interface SearchNodeOptions extends TlsNodeOptions {
    host: string;
    port: number;
    esUrl?: string;
    scheme?: string;
    esAuth?: string;
    esToken?: string;
    user?: string;
    password?: string;
}

/** RabbitMQ: the management API is on its own port, and the vhost is part of the URL. */
export interface RabbitMQNodeOptions extends ConnectionTarget {
    connectionUrl?: string;
    vhost?: string;
    managementPort?: number;
    managementUrl?: string;
    managementUseSSL?: boolean;
}

/** ZooKeeper: an optional auth scheme, no credentials in the usual sense. */
export interface ZooKeeperNodeOptions extends ConnectionTarget {
    connectionUrl?: string;
    zookeeperAuthScheme?: string;
}

/** SMB: the share is carried in `database`, the way a keyspace is for Cassandra. */
/** SMB: the share is the `database` field, the domain is the shared one. */
export type SmbNodeOptions = ConnectionTarget;

/** etcd: host:port, or a full http(s) URL; user and password enable token auth. */
export interface EtcdNodeOptions extends ConnectionTarget {
    connectionUrl?: string;
}
