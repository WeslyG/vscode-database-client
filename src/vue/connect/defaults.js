/**
 * What a freshly picked database type fills in. The form used to carry this as a 190-line
 * switch inside a watcher; as a table it is data, it can be read, and it can be tested
 * without mounting the component.
 *
 * host is set separately, because every type starts on localhost.
 */
export const defaultHost = "127.0.0.1";

export const connectionDefaults = {
  MySQL: {
    user: "root",
    port: 3306,
    database: null,
  },
  PostgreSQL: {
    user: "postgres",
    encrypt: false,
    port: 5432,
    database: "postgres",
  },
  Redshift: {
    user: "awsuser",
    password: "",
    encrypt: false,
    port: 5439,
    database: "dev",
    useSSL: true,
    connectTimeout: 5000,
    requestTimeout: 10000,
  },
  Snowflake: {
    account: "",
    host: "",
    port: 443,
    user: "",
    password: "",
    database: "",
    schema: "PUBLIC",
    warehouse: "",
    role: "",
    authenticator: "SNOWFLAKE",
    useSSL: true,
    connectTimeout: 5000,
    requestTimeout: 10000,
  },
  ClickHouse: {
    user: "default",
    password: "",
    port: 8123,
    database: "default",
    useSSL: false,
  },
  Doris: {
    user: "root",
    password: "",
    port: 9030,
    database: "",
    useSSL: false,
  },
  TDengine: {
    user: "root",
    password: "taosdata",
    port: 6041,
    database: "",
    useSSL: false,
    connectTimeout: 5000,
    requestTimeout: 10000,
  },
  Cassandra: {
    user: "cassandra",
    password: "cassandra",
    port: 9042,
    database: "",
    localDataCenter: "datacenter1",
    useSSL: false,
    connectTimeout: 5000,
    requestTimeout: 10000,
  },
  DuckDB: {
    user: null,
    password: null,
    port: null,
    database: null,
    dbPath: "",
    useSSL: false,
  },
  KingbaseES: {
    user: "system",
    encrypt: false,
    port: 54321,
    database: "test",
  },
  Dameng: {
    user: "SYSDBA",
    encrypt: false,
    port: 5236,
    database: "SYSDBA",
  },
  Oracle: {
    user: "system",
    port: 1521,
    database: "FREEPDB1",
  },
  SqlServer: {
    user: "sa",
    encrypt: true,
    port: 1433,
    database: "master",
  },
  ElasticSearch: {
    host: "127.0.0.1:9200",
    user: null,
    port: null,
    database: null,
  },
  Kafka: {
    host: "127.0.0.1:9092",
    brokers: "127.0.0.1:9092",
    clientId: "dbclient",
    kafkaAuth: "none",
    port: null,
    user: null,
    password: null,
    database: null,
    useSSL: false,
  },
  RabbitMQ: {
    user: "guest",
    password: "guest",
    port: 5672,
    database: "/",
    vhost: "/",
    managementPort: 15672,
    useSSL: false,
  },
  S3: {
    host: "",
    port: null,
    user: null,
    password: null,
    database: null,
    region: "us-east-1",
    endpoint: "",
    accessKeyId: "",
    secretAccessKey: "",
    sessionToken: "",
    bucket: "",
    useSSL: true,
    forcePathStyle: false,
    connectTimeout: 5000,
    requestTimeout: 30000,
  },
  Redis: {
    port: 6379,
    user: null,
    database: "0",
    redisMode: "single",
    sentinelMaster: "",
    sentinels: "",
    useSSL: false,
    sslVerify: false,
  },
  MongoDB: {
    user: null,
    password: null,
    port: 27017,
    replicaSet: "",
    useSSL: false,
    sslVerify: false,
  },
  Neo4j: {
    user: "neo4j",
    password: "",
    port: 7687,
    database: "neo4j",
    useSSL: false,
    connectTimeout: 5000,
    requestTimeout: 10000,
  },
  ZooKeeper: {
    user: "",
    password: "",
    port: 2181,
    database: "/",
    useSSL: false,
    connectTimeout: 5000,
    requestTimeout: 10000,
    zookeeperAuthScheme: "digest",
  },
  FTP: {
    port: 21,
    user: null,
  },
};

/**
 * The option fields a type resets, starting from localhost. Types with no entry keep
 * whatever the form already had.
 */
export function defaultsFor(dbType) {
  const values = connectionDefaults[dbType];
  if (!values) {
    return { host: defaultHost };
  }
  return { host: defaultHost, ...values };
}
