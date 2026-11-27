const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

// --- registration ---------------------------------------------------------

const constants = read("src/common/constants.ts");
assert.match(constants, /CASSANDRA\s*=\s*"Cassandra"/);

const pkg = JSON.parse(read("package.json"));
assert.match(pkg.dependencies["cassandra-driver"], /^\^4\./);

const webpackConfig = read("webpack.config.js");
assert.match(webpackConfig, /'cassandra-driver':\s*'commonjs cassandra-driver'/);

const vscodeIgnore = read(".vscodeignore");
assert.match(vscodeIgnore, /!node_modules\/cassandra-driver\/\*\*/);
assert.match(vscodeIgnore, /!node_modules\/adm-zip\/\*\*/);

const connectionManager = read("src/service/connectionManager.ts");
assert.match(connectionManager, /CassandraConnection/);
assert.match(connectionManager, /case DatabaseType\.CASSANDRA:[\s\S]*new CassandraConnection/);

const serviceManager = read("src/service/serviceManager.ts");
assert.match(serviceManager, /CassandraDialect/);
assert.match(serviceManager, /case DatabaseType\.CASSANDRA:\s*\n\s*return new CassandraDialect/);
assert.match(serviceManager, /CassandraPageService/);

const connectionNode = read("src/model/database/connectionNode.ts");
assert.match(connectionNode, /icon\/cassandra\.svg/);
assert.match(connectionNode, /this\.dbType == DatabaseType\.CASSANDRA[\s\S]*this\.iconPath/);
assert.match(connectionNode, /this\.dbType != DatabaseType\.CASSANDRA[\s\S]*this\.contextValue == ModelType\.CONNECTION/);

const schemaNode = read("src/model/database/schemaNode.ts");
assert.match(schemaNode, /DatabaseType\.CASSANDRA[\s\S]*new TableGroup/);
assert.match(schemaNode, /DatabaseType\.CASSANDRA[\s\S]*'keyspace'/);

const tableGroup = read("src/model/main/tableGroup.ts");
assert.match(tableGroup, /DatabaseType\.CASSANDRA/);

const vue = readConnectSource();
assert.match(vue, /Cassandra/);
assert.match(vue, /resources\/icon\/cassandra\.svg/);
assert.match(readConnectSource.defaults(), /Cassandra:[\s\S]*?port: 9042/);
assert.match(readConnectSource.defaults(), /Cassandra:[\s\S]*?localDataCenter: "datacenter1"/);
assert.match(vue, /connectionOption\.dbType == 'Cassandra'[\s\S]*localDataCenter/);
assert.match(vue, /'TDengine', 'Cassandra', 'PostgreSQL'/);

const iconPath = path.resolve(__dirname, "..", "resources/icon/cassandra.svg");
assert.ok(fs.existsSync(iconPath));
assert.match(fs.readFileSync(iconPath, "utf8"), /<svg/);

assert.match(read("README.md"), /Cassandra/);
// Cassandra is verified against a real container now, so tested.md records it as working
assert.match(read("tested.md"), /\| Cassandra \| `cassandra:4\.1` \| ✅ \|/);

// --- dialect --------------------------------------------------------------

const { requireTs } = require("./testSetup");
const { DatabaseType } = requireTs("src/common/constants.ts");
const { CassandraDialect } = requireTs("src/service/dialect/cassandraDialect.ts");
const { CassandraPageService } = requireTs("src/service/page/cassandraPageService.ts");
const { placeholderStyle } = requireTs("src/common/sqlDialect.js");

assert.strictEqual(DatabaseType.CASSANDRA, "Cassandra");
assert.strictEqual(placeholderStyle(DatabaseType.CASSANDRA), "question");

const dialect = new CassandraDialect();
assert.match(dialect.showSchemas(), /system_schema\.keyspaces/i);
assert.match(dialect.showSchemas(), /keyspace_name AS "schema"/i);
assert.match(dialect.showTables("ks"), /system_schema\.tables/i);
assert.match(dialect.showTables("ks"), /keyspace_name = 'ks'/);
assert.match(dialect.showTables("ks"), /table_name AS name/);
assert.match(dialect.showColumns("ks", "events"), /system_schema\.columns/i);
assert.match(dialect.showColumns("ks", "events"), /table_name = 'events'/);
assert.match(dialect.showColumns("ks", "events"), /kind AS "key"/);
assert.match(dialect.showColumns("ks", "events"), /type AS "simpleType"/);
assert.match(dialect.showViews("ks"), /system_schema\.views/i);
assert.strictEqual(dialect.buildPageSql("ks", "events", 100), 'SELECT * FROM "ks"."events" LIMIT 100;');
// TableNode hands over names it has already wrapped. Quoting those again produced
// SELECT * FROM """demo"""."""customers""", and CQL read the keyspace as '"demo"'.
assert.strictEqual(dialect.buildPageSql('"demo"', '"customers"', 100), 'SELECT * FROM "demo"."customers" LIMIT 100;');
assert.strictEqual(dialect.countSql('"demo"', '"customers"'), 'SELECT count(*) FROM "demo"."customers";');
assert.strictEqual(dialect.countSql("ks", "events"), 'SELECT count(*) FROM "ks"."events";');
assert.strictEqual(dialect.createDatabase("ks"), "CREATE KEYSPACE \"ks\" WITH replication = {'class': 'SimpleStrategy', 'replication_factor': 1};");
assert.match(dialect.tableTemplate(), /PRIMARY KEY \(id\)/);
assert.match(dialect.viewTemplate(), /CREATE MATERIALIZED VIEW/);
assert.match(dialect.showTableSource("ks", "events"), /system_schema\.tables/);
assert.match(dialect.showViewSource("ks", "events_by_day"), /system_schema\.views/);
assert.strictEqual(dialect.pingDataBase("ks"), 'USE "ks"');
assert.strictEqual(dialect.pingDataBase(""), null);
// the message names the database and the operation instead of "Method not implemented."
assert.throws(() => dialect.updateColumn("t", "c", "int", "", "YES"), /Cassandra does not support changing a column/);
assert.throws(() => dialect.truncateDatabase("ks"), /Cassandra does not support truncating every table of a database/);
assert.throws(() => dialect.showProcedures("ks"), /Cassandra does not support listing stored procedures/);
assert.throws(() => dialect.procedureTemplate(), /Cassandra does not support a procedure template/);

const pageService = new CassandraPageService();
assert.strictEqual(pageService.build("SELECT * FROM ks.events;", 1, 50), "SELECT * FROM ks.events LIMIT 50");
assert.strictEqual(pageService.build("SELECT * FROM ks.events;", 3, 50), "SELECT * FROM ks.events LIMIT 50");

// --- connection -----------------------------------------------------------

const driverPath = require.resolve("cassandra-driver");
const clients = [];
class MockClient {
  constructor(options) {
    this.options = options;
    this.calls = [];
    clients.push(this);
  }

  on() {
    return this;
  }

  connect(callback) {
    this.calls.push(["connect"]);
    callback(null);
  }

  execute(sql, params, options, callback) {
    this.calls.push(["execute", sql, params, options]);
    if (/fail/i.test(sql)) {
      callback(new Error("query failed"));
      return;
    }
    callback(null, {
      rows: [{ id: 1, name: "row" }],
      columns: [{ name: "id", type: { code: 1 } }, { name: "name", type: { code: 12 } }],
    });
  }

  shutdown() {
    this.calls.push(["shutdown"]);
    return Promise.resolve();
  }
}

const mockDriver = {
  Client: MockClient,
  auth: {
    PlainTextAuthProvider: class PlainTextAuthProvider {
      constructor(user, password) {
        this.user = user;
        this.password = password;
      }
    },
  },
  types: {},
};
require.cache[driverPath] = { id: driverPath, filename: driverPath, loaded: true, exports: mockDriver };

const {
  CassandraConnection,
  createCassandraClientOptions,
} = requireTs("src/service/connect/cassandraConnection.ts");

const node = {
  host: "127.0.0.1, 127.0.0.2",
  port: 9042,
  user: "cassandra",
  password: "secret",
  database: "ks",
  localDataCenter: "dc1",
  connectTimeout: 3000,
  requestTimeout: 7000,
};

const clientOptions = createCassandraClientOptions(node);
assert.deepStrictEqual(clientOptions.contactPoints, ["127.0.0.1", "127.0.0.2"]);
assert.strictEqual(clientOptions.localDataCenter, "dc1");
assert.strictEqual(clientOptions.protocolOptions.port, 9042);
assert.strictEqual(clientOptions.keyspace, "ks");
assert.strictEqual(clientOptions.socketOptions.connectTimeout, 3000);
assert.strictEqual(clientOptions.authProvider.user, "cassandra");
assert.strictEqual(clientOptions.authProvider.password, "secret");

const defaults = createCassandraClientOptions({ host: "", port: null });
assert.deepStrictEqual(defaults.contactPoints, ["127.0.0.1"]);
assert.strictEqual(defaults.protocolOptions.port, 9042);
assert.strictEqual(defaults.localDataCenter, "datacenter1");
assert.strictEqual(defaults.keyspace, undefined);
assert.strictEqual(defaults.authProvider, undefined);

function connectPromise(connection) {
  return new Promise((resolve, reject) => {
    connection.connect((err) => (err ? reject(err) : resolve()));
  });
}

function queryPromise(connection, sql, values) {
  return new Promise((resolve, reject) => {
    const handler = (err, rows, fields) => (err ? reject(err) : resolve({ rows, fields }));
    if (values) {
      connection.query(sql, values, handler);
    } else {
      connection.query(sql, handler);
    }
  });
}

(async () => {
  const connection = new CassandraConnection(node);
  await connectPromise(connection);
  assert.strictEqual(connection.isAlive(), true);
  assert.strictEqual(clients.length, 1);
  assert.strictEqual(clients[0].options.keyspace, "ks");
  assert.deepStrictEqual(clients[0].calls[0], ["connect"]);

  const bound = await queryPromise(connection, "SELECT * FROM ks.events WHERE id = ?", [42]);
  assert.deepStrictEqual(bound.rows, [{ id: 1, name: "row" }]);
  assert.deepStrictEqual(bound.fields, [{ name: "id", type: 1 }, { name: "name", type: 12 }]);
  const boundCall = clients[0].calls.find((call) => call[0] === "execute");
  assert.strictEqual(boundCall[1], "SELECT * FROM ks.events WHERE id = ?");
  assert.deepStrictEqual(boundCall[2], [42]);
  assert.strictEqual(boundCall[3].prepare, true);
  assert.strictEqual(boundCall[3].readTimeout, 7000);

  const plain = await queryPromise(connection, "SELECT * FROM ks.events");
  assert.deepStrictEqual(plain.rows, [{ id: 1, name: "row" }]);
  const plainCall = clients[0].calls.filter((call) => call[0] === "execute")[1];
  assert.strictEqual(plainCall[2], null);
  assert.strictEqual(plainCall[3].prepare, false);

  await assert.rejects(() => queryPromise(connection, "fail"), /query failed/);

  connection.beginTransaction((err) => assert.strictEqual(err, null));
  connection.commit();
  connection.rollback();
  connection.end();
  assert.strictEqual(connection.isAlive(), false);
  assert.ok(clients[0].calls.some((call) => call[0] === "shutdown"));

  const notOpen = new CassandraConnection(node);
  await assert.rejects(() => queryPromise(notOpen, "SELECT 1"), /not open/);

  console.log("cassandra tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
