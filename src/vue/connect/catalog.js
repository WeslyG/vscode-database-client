/**
 * The database picker's data: what every type looks like as a chip, and how the picker groups
 * them. Both are plain tables, so they live next to the form rather than inside it.
 */
export const fallbackDbLogo = {
  text: "DB",
  bg: "#f3f4f6",
  color: "#4b5563",
};

export const dbLogoMap = {
  MySQL: {
    icon: require("@/../resources/icon/mysql.svg"),
    text: "My",
    bg: "#fef3e2",
    color: "#d97706",
  },
  PostgreSQL: {
    icon: require("@/../resources/icon/pg_server.svg"),
    text: "PG",
    bg: "#e8f0ff",
    color: "#2563eb",
  },
  Redshift: {
    icon: require("@/../resources/icon/redshift.svg"),
    text: "RS",
    bg: "#f5edff",
    color: "#6d28d9",
  },
  Snowflake: {
    icon: require("@/../resources/icon/snowflake.svg"),
    text: "SF",
    bg: "#e0f7ff",
    color: "#0284c7",
  },
  ClickHouse: {
    icon: require("@/../resources/icon/clickhouse.svg"),
    text: "CH",
    bg: "#fef9c3",
    color: "#ca8a04",
  },
  Doris: {
    icon: require("@/../resources/icon/doris.svg"),
    text: "DO",
    bg: "#ecfdf5",
    color: "#0f766e",
  },
  TDengine: {
    icon: require("@/../resources/icon/tdengine.svg"),
    text: "TD",
    bg: "#eef2ff",
    color: "#0041CE",
  },
  Cassandra: {
    icon: require("@/../resources/icon/cassandra.svg"),
    text: "CA",
    bg: "#eef2ff",
    color: "#3b4a8c",
  },
  DuckDB: {
    icon: require("@/../resources/icon/duckdb.svg"),
    text: "DK",
    bg: "#fff7ed",
    color: "#f59e0b",
  },
  KingbaseES: {
    icon: require("@/../resources/icon/kingbase.svg"),
    text: "KB",
    bg: "#ecfeff",
    color: "#0891b2",
  },
  Dameng: {
    icon: require("@/../resources/icon/dameng.svg"),
    text: "DM",
    bg: "#f0fdf4",
    color: "#15803d",
  },
  Oracle: {
    icon: require("@/../resources/icon/oracle.svg"),
    text: "OR",
    bg: "#fff1f2",
    color: "#e11d48",
  },
  SqlServer: {
    icon: require("@/../resources/icon/sqlserver.svg"),
    text: "MS",
    bg: "#eef2ff",
    color: "#4338ca",
  },
  SQLite: {
    icon: require("@/../resources/icon/sqlite-icon.svg"),
    text: "SQ",
    bg: "#e6f6ff",
    color: "#0ea5e9",
  },
  MongoDB: {
    icon: require("@/../resources/icon/mongodb-icon.svg"),
    text: "MG",
    bg: "#eafaf1",
    color: "#16a34a",
  },
  Neo4j: {
    icon: require("@/../resources/icon/neo4j.svg"),
    text: "N4J",
    bg: "#e8f7f3",
    color: "#018b74",
  },
  ZooKeeper: {
    icon: require("@/../resources/icon/zookeeper.svg"),
    text: "ZK",
    bg: "#eaf6ff",
    color: "#1d4ed8",
  },
  Redis: {
    icon: require("@/../resources/icon/redis.svg"),
    text: "RD",
    bg: "#fef2f2",
    color: "#dc2626",
  },
  ElasticSearch: {
    icon: require("@/../resources/icon/elasticsearch.svg"),
    text: "ES",
    bg: "#ecfccb",
    color: "#65a30d",
  },
  Kafka: {
    icon: require("@/../resources/icon/kafka.svg"),
    text: "KA",
    bg: "#f8fafc",
    color: "#111827",
  },
  RabbitMQ: {
    icon: require("@/../resources/icon/rabbitmq.svg"),
    text: "MQ",
    bg: "#fff7ed",
    color: "#f97316",
  },
  S3: {
    icon: require("@/../resources/icon/s3.svg"),
    text: "S3",
    bg: "#fff7ed",
    color: "#c2410c",
  },
  SSH: {
    icon: require("@/../resources/icon/ssh.svg"),
    text: "SH",
    bg: "#f3f4f6",
    color: "#475569",
  },
  FTP: {
    icon: require("@/../resources/icon/ftp.svg"),
    text: "FTP",
    bg: "#eef2ff",
    color: "#4f46e5",
  },
};

export const databaseGroups = [
  {
    title: 'SQL',
    items: ['MySQL', 'PostgreSQL', 'SqlServer', 'Oracle', 'SQLite', 'KingbaseES', 'Dameng'],
  },
  {
    title: 'Analytics / OLAP',
    items: ['ClickHouse', 'Doris', 'TDengine', 'Snowflake', 'Redshift', 'DuckDB'],
  },
  {
    title: 'NoSQL',
    items: ['MongoDB', 'Cassandra', 'Redis', 'ElasticSearch', 'Neo4j', 'ZooKeeper'],
  },
  {
    title: 'Message brokers',
    items: ['Kafka', 'RabbitMQ'],
  },
  {
    title: 'Object storage',
    items: ['S3'],
  },
  {
    title: 'Remote access & files',
    items: ['SSH', 'FTP'],
  },
];
