/**
 * Which rows the connection form shows, per database type.
 *
 * These rules used to be spread over the template as eighteen `v-if` branches: the database
 * row's label was a nested ternary, "Include Databases" was hidden by a four-way `!=`
 * chain, and the SSL switch was a hardcoded array of eleven type names in the markup. A
 * type missing from that array simply had no TLS switch, and nothing said so.
 *
 * The table is the whole rule set. A type that is not listed gets the defaults below,
 * which is what the template did when every condition was false.
 */

/** What an unlisted type gets: the plain SQL shape. */
const defaults = {
  /** The database/keyspace field, and what to call it. */
  showDatabase: true,
  databaseLabel: "Databases",
  databasePlaceholder: null, // resolved to a translated string in the form
  /** "Include Databases": a filter for which databases the tree loads. */
  showIncludeDatabases: true,
  /** Credentials. MongoDB allows a connection string without a user. */
  showUsername: true,
  usernameRequired: true,
  /** Per-type extras. */
  showTimezone: false,
  showLocalDataCenter: false,
  showRedisMode: false,
  showMongo: false,
  /** Switches. */
  showSsh: true,
  showSsl: false,
  /**
   * Rows only this type has: `{ key, label, placeholder, required }` for a text field and
   * `{ key, label }` for a switch. They are drawn by the form itself, so a new share type
   * adds a row of data here instead of a component and a v-if in the template.
   */
  fields: [],
  switches: [],
};

const overrides = {
  MySQL: { showTimezone: true, showSsl: true },
  PostgreSQL: { showSsl: true },
  SqlServer: {},
  Oracle: {
    databaseLabel: "Service Name",
    databasePlaceholder: "FREEPDB1 / ORCLPDB1",
  },
  Cassandra: {
    databaseLabel: "Keyspace",
    showIncludeDatabases: false,
    showLocalDataCenter: true,
    showSsl: true,
  },
  Redis: {
    // Redis authenticates with a password, or an ACL user plus a password; the form has
    // always shown only the password field, so that is what the table says
    showUsername: false,
    showDatabase: false,
    showIncludeDatabases: false,
    showRedisMode: true,
    showSsl: true,
  },
  MongoDB: {
    showDatabase: false,
    showIncludeDatabases: false,
    showUsername: true,
    usernameRequired: false,
    showMongo: true,
    showSsl: true,
  },
  ClickHouse: { showSsl: true },
  TDengine: { showSsl: true },
  Kafka: { showSsl: true },
  RabbitMQ: { showSsl: true },
  S3: { showSsh: false, showSsl: true },
  Neo4j: { showSsl: true },
  // FTP is a file tree: the host/port grid, the encoding the server speaks, and no SSH
  // tunnel - the connector never read usingSSH, so the switch promised a tunnel that the
  // connection did not open
  FTP: {
    showDatabase: false,
    showIncludeDatabases: false,
    showSsh: false,
    fields: [{ key: "encoding", label: "Encoding", placeholder: "UTF8", required: true }],
    switches: [{ key: "showHidden", label: "Show Hidden File" }],
  },
  // file and tunnel types draw their own fields and have no host/port grid
  SQLite: { showSsh: false },
  DuckDB: { showSsh: false },
  SSH: { showSsh: false },
  ElasticSearch: { showSsh: false, showSsl: true },
  // SMB: the "database" field is the share, and there is no TLS switch - SMB3 negotiates
  // encryption itself, which this client does not drive
  SMB: {
    databaseLabel: "Share",
    databasePlaceholder: "share name",
    showIncludeDatabases: false,
    showSsl: false,
    showSsh: false,
    fields: [{ key: "domain", label: "Domain", placeholder: "WORKGROUP" }],
    switches: [{ key: "showHidden", label: "Show Hidden File" }],
  },
  // etcd keeps a flat keyspace: no database to pick, and authentication is optional
  Etcd: {
    showDatabase: false,
    showIncludeDatabases: false,
    showUsername: true,
    usernameRequired: false,
    showSsl: true,
    showSsh: true,
  },
};

/**
 * The rules for one type. Unknown types get the defaults, so a type added to the catalog
 * before its schema is written still renders the plain form instead of an empty one.
 */
export function formSchemaFor(dbType) {
  return { ...defaults, ...(overrides[dbType] || {}) };
}

/** The types the form has an explicit rule set for; used by the tests. */
export const formSchemaTypes = Object.keys(overrides);
