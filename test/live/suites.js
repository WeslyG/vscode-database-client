// One suite per database: the connection module, the node config, and the statements the
// extension itself would send. `dialect` entries are called with the real SqlDialect so the
// SQL the tree generates is what runs.
//
// The servers come from docker-compose.yml in this directory; the ports here are the ports
// it publishes. `node test/live/run.js` runs every suite whose server answers.
const { structDiffSteps } = require("./structDiff");
const { affectedRowsSteps } = require("./affectedRows");

async function sqlServerTransactions({ connection }) {
  const assert = require("node:assert/strict");
  const { requireTs } = require("../testSetup");
  requireTs("src/service/secretStore.ts");
  requireTs("src/model/database/connectionNode.ts");
  const { QueryUnit } = requireTs("src/service/queryUnit.ts");
  const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
  const { QueryPage } = requireTs("src/service/result/query.ts");
  const read = async (db, sql) => (await QueryUnit.queryPromise(db, sql, false)).rows;
  const state = "select @@SPID as spid, @@TRANCOUNT as depth";
  const insert = "insert into airdb_reg values (3, N'tx', @@SPID)";
  const check = "select amount as spid from airdb_reg where id = 3";
  const spid = await connection.withTransaction(async tx => {
    const [before] = await read(tx, state);
    assert.equal(before.depth, 1);
    await read(tx, insert);
    const [other] = await read(connection, state);
    assert.notEqual(other.spid, before.spid);
    assert.equal(other.depth, 0);
    assert.deepEqual(await read(tx, state), [before]);
    return before.spid;
  });
  assert.deepEqual(await read(connection, check), [{ spid }]);
  await QueryUnit.runBatch(connection, ["delete from airdb_reg where id = 3"]);
  await assert.rejects(QueryUnit.runBatch(connection, [insert, insert]), /duplicate|primary key/i);
  assert.deepEqual(await read(connection, check), []);

  const get = ConnectionManager.getConnection;
  const send = QueryPage.send;
  const messages = [];
  try {
    ConnectionManager.getConnection = async () => connection;
    QueryPage.send = async m => messages.push(m);
    const node = { key: "script", dbType: "SqlServer" };
    await QueryUnit.runQuery(`BEGIN TRAN; ${state}; ${insert}; ${check}; ROLLBACK;`, node);
    const results = messages.filter(m => m.res.data).map(m => m.res.data[0]);
    assert.deepEqual(messages.filter(m => m.type === "ERROR").map(m => m.res.message), []);
    assert.equal(results.length, 2);
    assert.equal(results[0].depth, 1);
    assert.equal(results[0].spid, results[1].spid);
    assert.deepEqual(await read(connection, check), []);
    const editor = sql => QueryUnit.runQuery(sql, node, { viewId: "manual" });
    await editor("BEGIN TRANSACTION; " + state);
    const start = messages.at(-1).res.data[0];
    assert.equal(start.depth, 1);
    await editor(insert + "; " + check);
    assert.equal(messages.at(-1).res.data[0].spid, start.spid);
    const [outside] = await read(connection, state);
    assert.notEqual(outside.spid, start.spid);
    assert.equal(outside.depth, 0);
    await editor("ROLLBACK; " + state);
    assert.deepEqual(messages.at(-1).res.data, [{ spid: start.spid, depth: 0 }]);
    assert.deepEqual(await read(connection, check), []);
    const session = "select DB_NAME() as db, OBJECT_ID('tempdb..#local_probe') as tmp";
    await editor("USE tempdb; CREATE TABLE #local_probe (id int); " + session);
    assert.equal(messages.at(-1).res.data[0].db, "tempdb");
    assert.ok(messages.at(-1).res.data[0].tmp != null);
    await QueryUnit.runQuery(session, node, { viewId: "next" });
    assert.deepEqual(messages.at(-1).res.data, [{ db: "master", tmp: null }]);
    await connection.withTransaction(async tx => {
      assert.deepEqual(await read(tx, session), [{ db: "master", tmp: null }]);
    });
    return `grid SPID ${spid}, editor SPID ${results[0].spid}, independent read and both rollbacks verified`;
  } finally {
    ConnectionManager.getConnection = get;
    QueryPage.send = send;
  }
}

async function sqlServerInterruptedScript({ connection }) {
  const assert = require("node:assert/strict");
  const { requireTs } = require("../testSetup");
  const { QueryUnit } = requireTs("src/service/queryUnit.ts");
  const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
  const { QueryPage } = requireTs("src/service/result/query.ts");
  const get = ConnectionManager.getConnection;
  const send = QueryPage.send;
  const messages = [];
  const node = { key: "script", dbType: "SqlServer" };
  const run = (viewId, sql) => QueryUnit.runQuery(sql, node, { viewId });
  // Read on a second socket without waiting behind the script barrier.
  const read = sql => new Promise((resolve, reject) =>
    connection.query(sql, (err, rows) => err ? reject(err) : resolve(rows)));
  try {
    ConnectionManager.getConnection = async () => connection;
    QueryPage.send = async m => messages.push(m);
    const first = run("interrupted", "BEGIN TRAN; INSERT INTO airdb_reg VALUES (7,N'pending',@@SPID); WAITFOR DELAY '00:00:09'");
    try {
      let waiting = false;
      for (let i = 0; i < 100; i++) {
        await new Promise(resolve => setTimeout(resolve, 30));
        const rows = await read("SELECT id FROM airdb_reg WITH (NOLOCK) WHERE id = 7 AND amount IN " +
          "(SELECT session_id FROM sys.dm_exec_requests WHERE wait_type = 'WAITFOR')");
        if (rows.length) { waiting = true; break; }
      }
      assert.ok(waiting, "first editor script reached WAITFOR inside its open transaction");
      const socket = connection.connections.find(entry => entry?.actual?.inTransaction).actual;
      const queued = run("interrupted", "INSERT INTO airdb_reg VALUES (8,N'stale',@@SPID)");
      const other = run("other", "SELECT @@TRANCOUNT AS depth");
      await new Promise(resolve => setImmediate(resolve));
      socket.close();
      await Promise.all([first, queued, other]);
      assert.deepEqual(await read("SELECT id FROM airdb_reg WHERE id IN (7,8)"), []);
      const errors = messages.filter(m => m.queryOption.viewId === "interrupted" && m.type === "ERROR");
      assert.equal(errors.length, 2);
      assert.match(errors.find(m => m.res.sql.startsWith("INSERT")).res.message, /transaction.*lost/i);
      assert.deepEqual(messages.find(m => m.queryOption.viewId === "other" && m.type === "DATA").res.data, [{ depth: 0 }]);
      return "Lost the first script inside WAITFOR, refused the queued insert, independent editor ran, zero rows";
    } finally {
      await first;
    }
  } finally {
    ConnectionManager.getConnection = get;
    QueryPage.send = send;
  }
}

const sqlCrud = (t, ddl) => (t2) => [
  { name: "select 1", sql: "select 1 as one", expect: "rows" },
  { name: "drop table", sql: `drop table if exists ${t2.table}` },
  { name: "create table", sql: ddl.create(t2.table) },
  { name: "insert", sql: ddl.insert(t2.table) },
  { name: "select rows", sql: `select * from ${t2.table}`, expect: "rows", min: 2 },
  { name: "semicolon in literal", sql: "select ';' as sep", expect: "rows" },
  { name: "update", sql: ddl.update(t2.table) },
  { name: "read back", sql: `select * from ${t2.table}`, expect: "rows", min: 2 },
  { name: "delete", sql: ddl.delete(t2.table) },
  { name: "count", sql: ddl.count(t2.table), expect: "rows" }
];

module.exports = {
  mysql80: {
    name: "MySQL 8.0",
    module: "src/service/connect/mysqlConnection.ts",
    export: "MysqlConnection",
    dbType: "MySQL",
    dialectModule: "src/service/dialect/mysqlDialect.ts",
    dialectExport: "MysqlDialect",
    database: "airdb_reg",
    table: "airdb_reg",
    diff: { schema: "airdb_reg", typeMarker: "varchar(50)" },
    node: { host: "127.0.0.1", port: 59301, user: "root", password: "airdb", database: "airdb_reg" },
    cleanup: (t2) => [{ name: "drop", sql: `drop table if exists ${t2.table}` },
        ...["airdb_diff_a", "airdb_diff_extra", "airdb_diff_new"].map((t) => ({ name: `drop ${t}`, sql: `drop table if exists ${t}` }))],
    steps: (ctx) => [...sqlCrud("airdb_reg", {
      create: (t) => `create table ${t} (id int primary key, name varchar(50), amount decimal(10,2))`,
      insert: (t) => `insert into ${t} values (1,'alpha',1.5),(2,'beta',2.5)`,
      update: (t) => `update ${t} set amount = 42.25 where id = 1`,
      delete: (t) => `delete from ${t} where id = 2`,
      count: (t) => `select count(*) as c from ${t}`
    })(ctx), ...affectedRowsSteps("airdb_reg"), ...structDiffSteps(ctx)],
    dialect: {
      showTables: ({ database, dialect }) => ({
        sql: dialect.showTables(database),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      }),
      showColumns: ({ database, table, dialect }) => ({
        sql: dialect.showColumns(database, table),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(`"${c}"`))
      }),
      countSql: ({ database, table, dialect }) => ({
        sql: dialect.countSql(database, table),
        check: (rows) => Array.isArray(rows) && rows.length === 1
      })
    },
    foreign: "GET /_cat/indices"
  },
  mysql9: {
    name: "MySQL 9.7",
    module: "src/service/connect/mysqlConnection.ts",
    export: "MysqlConnection",
    dbType: "MySQL",
    dialectModule: "src/service/dialect/mysqlDialect.ts",
    dialectExport: "MysqlDialect",
    database: "airdb_reg",
    table: "airdb_reg",
    node: { host: "127.0.0.1", port: 59304, user: "root", password: "airdb", database: "airdb_reg" },
    cleanup: (t2) => [{ name: "drop", sql: `drop table if exists ${t2.table}` }],
    steps: sqlCrud("airdb_reg", {
      create: (t) => `create table ${t} (id int primary key, name varchar(50), amount decimal(10,2))`,
      insert: (t) => `insert into ${t} values (1,'alpha',1.5),(2,'beta',2.5)`,
      update: (t) => `update ${t} set amount = 42.25 where id = 1`,
      delete: (t) => `delete from ${t} where id = 2`,
      count: (t) => `select count(*) as c from ${t}`
    }),
    dialect: {
      showTables: ({ database, dialect }) => ({
        sql: dialect.showTables(database),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      }),
      showColumns: ({ database, table, dialect }) => ({
        sql: dialect.showColumns(database, table),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(`"${c}"`))
      }),
      countSql: ({ database, table, dialect }) => ({
        sql: dialect.countSql(database, table),
        check: (rows) => Array.isArray(rows) && rows.length === 1
      })
    },
    foreign: "GET /_cat/indices"
  },
  mysql57: {
    name: "MySQL 5.7",
    module: "src/service/connect/mysqlConnection.ts",
    export: "MysqlConnection",
    dbType: "MySQL",
    dialectModule: "src/service/dialect/mysqlDialect.ts",
    dialectExport: "MysqlDialect",
    database: "airdb_reg",
    table: "airdb_reg",
    node: { host: "127.0.0.1", port: 59303, user: "root", password: "airdb", database: "airdb_reg" },
    cleanup: (t2) => [{ name: "drop", sql: `drop table if exists ${t2.table}` }],
    steps: sqlCrud("airdb_reg", {
      create: (t) => `create table ${t} (id int primary key, name varchar(50), amount decimal(10,2))`,
      insert: (t) => `insert into ${t} values (1,'alpha',1.5),(2,'beta',2.5)`,
      update: (t) => `update ${t} set amount = 42.25 where id = 1`,
      delete: (t) => `delete from ${t} where id = 2`,
      count: (t) => `select count(*) as c from ${t}`
    }),
    dialect: {
      showTables: ({ database, dialect }) => ({
        sql: dialect.showTables(database),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      }),
      showColumns: ({ database, table, dialect }) => ({
        sql: dialect.showColumns(database, table),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(`"${c}"`))
      }),
      countSql: ({ database, table, dialect }) => ({
        sql: dialect.countSql(database, table),
        check: (rows) => Array.isArray(rows) && rows.length === 1
      })
    },
    foreign: "GET /_cat/indices"
  },
  mysql84: {
    name: "MySQL 8.4",
    module: "src/service/connect/mysqlConnection.ts",
    export: "MysqlConnection",
    dbType: "MySQL",
    dialectModule: "src/service/dialect/mysqlDialect.ts",
    dialectExport: "MysqlDialect",
    database: "airdb_reg",
    table: "airdb_reg",
    node: { host: "127.0.0.1", port: 59302, user: "root", password: "airdb", database: "airdb_reg" },
    cleanup: (t2) => [{ name: "drop", sql: `drop table if exists ${t2.table}` }],
    steps: sqlCrud("airdb_reg", {
      create: (t) => `create table ${t} (id int primary key, name varchar(50), amount decimal(10,2))`,
      insert: (t) => `insert into ${t} values (1,'alpha',1.5),(2,'beta',2.5)`,
      update: (t) => `update ${t} set amount = 42.25 where id = 1`,
      delete: (t) => `delete from ${t} where id = 2`,
      count: (t) => `select count(*) as c from ${t}`
    }),
    dialect: {
      showTables: ({ database, dialect }) => ({
        sql: dialect.showTables(database),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      }),
      showColumns: ({ database, table, dialect }) => ({
        sql: dialect.showColumns(database, table),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(`"${c}"`))
      }),
      countSql: ({ database, table, dialect }) => ({
        sql: dialect.countSql(database, table),
        check: (rows) => Array.isArray(rows) && rows.length === 1
      })
    },
    foreign: "GET /_cat/indices"
  },
  mongo7: {
    name: "MongoDB 7.0",
    module: "src/service/connect/mongoConnection.ts",
    export: "MongoConnection",
    dbType: "MongoDB",
    dialectModule: "src/service/dialect/mongoDialect.ts",
    dialectExport: "MongoDialect",
    database: "airdb_reg",
    table: "items",
    node: { host: "127.0.0.1", port: 59321, database: "airdb_reg" },
    steps: () => [
      { name: "drop collection", sql: "db('airdb_reg').collection(\"items\").drop()", expect: "ok" },
      { name: "insertOne", sql: "db('airdb_reg').collection(\"items\").insertOne({\"name\":\"alpha\",\"amount\":1.5})", expect: "ok" },
      { name: "insertMany", sql: "db('airdb_reg').collection(\"items\").insertMany([{\"name\":\"beta\",\"amount\":2.5},{\"name\":\"gamma\",\"amount\":3.5}])", expect: "ok" },
      { name: "find toArray", sql: "db('airdb_reg').collection(\"items\").find({\"name\":\"alpha\"}).toArray()", expect: "rows" },
      { name: "find without toArray is a clear error", sql: "db('airdb_reg').collection(\"items\").find({})", expect: "error" },
      { name: "updateOne", sql: "db('airdb_reg').collection(\"items\").updateOne({\"name\":\"alpha\"},{$set:{\"amount\":42}})", expect: "ok" },
      { name: "read back", sql: "db('airdb_reg').collection(\"items\").find({\"amount\":42}).toArray()", expect: "rows" },
      { name: "deleteOne", sql: "db('airdb_reg').collection(\"items\").deleteOne({\"name\":\"beta\"})", expect: "ok" },
      { name: "count", sql: "db('airdb_reg').collection(\"items\").countDocuments({})", expect: "number" },
      { name: "semicolon in literal", sql: "db('airdb_reg').collection(\"items\").find({\"name\":\"a;b\"}).toArray()", expect: "rows", min: 0 }
    ],
    cleanup: () => [{ name: "drop", sql: "db('airdb_reg').collection(\"items\").drop()", expect: "ok" }],
    dialect: {},
    foreign: "GET /_cat/indices"
  },
  clickhouse25: {
    name: "ClickHouse 25.3",
    module: "src/service/connect/clickHouseConnection.ts",
    export: "ClickHouseConnection",
    dbType: "ClickHouse",
    dialectModule: "src/service/dialect/clickHouseDialect.ts",
    dialectExport: "ClickHouseDialect",
    database: "default",
    table: "airdb_reg",
    node: { host: "127.0.0.1", port: 59333, user: "airdb", password: "airdb", database: "default" },
    steps: () => [
      { name: "select 1", sql: "select 1 as one", expect: "rows" },
      { name: "drop table", sql: "drop table if exists airdb_reg" },
      { name: "create table", sql: "create table airdb_reg (id Int32, name String, amount Float64) engine = MergeTree order by id" },
      { name: "insert", sql: "insert into airdb_reg values (1,'alpha',1.5),(2,'beta',2.5)" },
      { name: "select rows", sql: "select * from airdb_reg order by id", expect: "rows", min: 2 },
      { name: "semicolon in literal", sql: "select ';' as sep", expect: "rows" },
      { name: "update", sql: "alter table airdb_reg update amount = 42.25 where id = 1" },
      { name: "delete", sql: "alter table airdb_reg delete where id = 2" },
      { name: "count", sql: "select count(*) as c from airdb_reg", expect: "rows" }
    ],
    cleanup: () => [{ name: "drop", sql: "drop table if exists airdb_reg" }],
    dialect: {
      showTables: ({ database, dialect }) => ({
        sql: dialect.showTables(database),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      }),
      showColumns: ({ database, table, dialect }) => ({
        sql: dialect.showColumns(database, table),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(c))
      })
    },
    foreign: "GET /_cat/indices"
  },
  cassandra5: {
    readySeconds: 150,
    name: "Cassandra 5.0",
    module: "src/service/connect/cassandraConnection.ts",
    export: "CassandraConnection",
    dbType: "Cassandra",
    dialectModule: "src/service/dialect/cassandraDialect.ts",
    dialectExport: "CassandraDialect",
    database: "airdb_reg",
    table: "airdb_reg.items",
    node: { host: "127.0.0.1", port: 59342, localDataCenter: "datacenter1" },
    steps: () => [
      { name: "drop keyspace", sql: "drop keyspace if exists airdb_reg", expect: "ok" },
      { name: "create keyspace", sql: "create keyspace if not exists airdb_reg with replication = {'class':'SimpleStrategy','replication_factor':1}", expect: "ok" },
      { name: "create table", sql: "create table airdb_reg.items (id int primary key, name text, amount double)", expect: "ok" },
      { name: "insert", sql: "insert into airdb_reg.items (id, name, amount) values (1,'alpha',1.5)", expect: "ok" },
      { name: "insert second", sql: "insert into airdb_reg.items (id, name, amount) values (2,'beta',2.5)", expect: "ok" },
      { name: "select rows", sql: "select * from airdb_reg.items", expect: "rows", min: 2 },
      { name: "semicolon in literal", sql: "insert into airdb_reg.items (id, name, amount) values (3,'a;b',3.5)", expect: "ok" },
      { name: "literal kept whole", sql: "select name from airdb_reg.items where id = 3", expect: "rows" },
      { name: "update", sql: "update airdb_reg.items set amount = 42.25 where id = 1", expect: "ok" },
      { name: "read back", sql: "select amount from airdb_reg.items where id = 1", expect: "rows" },
      { name: "delete", sql: "delete from airdb_reg.items where id = 2", expect: "ok" },
      { name: "count", sql: "select count(*) as c from airdb_reg.items", expect: "rows" }
    ],
    cleanup: () => [{ name: "drop", sql: "drop keyspace if exists airdb_reg", expect: "ok" }],
    dialect: {
      showTables: ({ database, dialect }) => ({
        sql: dialect.showTables(database),
        check: (rows) => JSON.stringify(rows).includes("items")
      }),
      showColumns: ({ database, dialect }) => ({
        sql: dialect.showColumns(database, "items"),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(c))
      })
    },
    foreign: "GET /_cat/indices"
  },
  neo4j5: {
    name: "Neo4j 5",
    module: "src/service/connect/neo4jConnection.ts",
    export: "Neo4jConnection",
    dbType: "Neo4j",
    dialectModule: "src/service/dialect/sqlDialect.ts",
    dialectExport: "SqlDialect",
    database: "neo4j",
    table: "AirDBReg",
    node: { host: "127.0.0.1", port: 59361, user: "neo4j", password: "airdbpass", database: "neo4j" },
    steps: () => [
      { name: "clean", sql: "MATCH (n:AirDBReg) DETACH DELETE n", expect: "ok" },
      { name: "create node", sql: "CREATE (n:AirDBReg {name:'alpha', amount:1.5}) RETURN n", expect: "rows" },
      { name: "create second", sql: "CREATE (n:AirDBReg {name:'beta', amount:2.5})", expect: "ok" },
      { name: "match", sql: "MATCH (n:AirDBReg) RETURN n.name AS name, n.amount AS amount ORDER BY name", expect: "rows", min: 2 },
      { name: "update", sql: "MATCH (n:AirDBReg {name:'alpha'}) SET n.amount = 42.25 RETURN n.amount AS amount", expect: "rows" },
      { name: "read back", sql: "MATCH (n:AirDBReg {name:'alpha'}) RETURN n.amount AS amount", expect: "rows" },
      { name: "semicolon in literal", sql: "CREATE (n:AirDBReg {name:'a;b'}) RETURN n.name AS name", expect: "rows" },
      { name: "delete", sql: "MATCH (n:AirDBReg {name:'beta'}) DELETE n", expect: "ok" },
      { name: "count", sql: "MATCH (n:AirDBReg) RETURN count(n) AS c", expect: "rows" }
    ],
    cleanup: () => [{ name: "drop", sql: "MATCH (n:AirDBReg) DETACH DELETE n", expect: "ok" }],
    dialect: {},
    foreign: "GET /_cat/indices"
  },
  mongo44: {
    name: "MongoDB 4.4",
    module: "src/service/connect/mongoConnection.ts",
    export: "MongoConnection",
    dbType: "MongoDB",
    dialectModule: "src/service/dialect/mongoDialect.ts",
    dialectExport: "MongoDialect",
    database: "airdb_reg",
    table: "items",
    node: { host: "127.0.0.1", port: 59323, database: "airdb_reg" },
    steps: () => [
      { name: "drop collection", sql: "db('airdb_reg').collection(\"items\").drop()", expect: "ok" },
      { name: "insertOne", sql: "db('airdb_reg').collection(\"items\").insertOne({\"name\":\"alpha\",\"amount\":1.5})", expect: "ok" },
      { name: "insertMany", sql: "db('airdb_reg').collection(\"items\").insertMany([{\"name\":\"beta\",\"amount\":2.5},{\"name\":\"gamma\",\"amount\":3.5}])", expect: "ok" },
      { name: "find toArray", sql: "db('airdb_reg').collection(\"items\").find({\"name\":\"alpha\"}).toArray()", expect: "rows" },
      { name: "find without toArray is a clear error", sql: "db('airdb_reg').collection(\"items\").find({})", expect: "error" },
      { name: "updateOne", sql: "db('airdb_reg').collection(\"items\").updateOne({\"name\":\"alpha\"},{$set:{\"amount\":42}})", expect: "ok" },
      { name: "read back", sql: "db('airdb_reg').collection(\"items\").find({\"amount\":42}).toArray()", expect: "rows" },
      { name: "deleteOne", sql: "db('airdb_reg').collection(\"items\").deleteOne({\"name\":\"beta\"})", expect: "ok" },
      { name: "count", sql: "db('airdb_reg').collection(\"items\").countDocuments({})", expect: "number" },
      { name: "semicolon in literal", sql: "db('airdb_reg').collection(\"items\").find({\"name\":\"a;b\"}).toArray()", expect: "rows", min: 0 }
    ],
    cleanup: () => [{ name: "drop", sql: "db('airdb_reg').collection(\"items\").drop()", expect: "ok" }],
    dialect: {},
    foreign: "GET /_cat/indices"
  },
  mongo8: {
    name: "MongoDB 8.3",
    module: "src/service/connect/mongoConnection.ts",
    export: "MongoConnection",
    dbType: "MongoDB",
    dialectModule: "src/service/dialect/mongoDialect.ts",
    dialectExport: "MongoDialect",
    database: "airdb_reg",
    table: "items",
    node: { host: "127.0.0.1", port: 59322, database: "airdb_reg" },
    steps: () => [
      { name: "drop collection", sql: "db('airdb_reg').collection(\"items\").drop()", expect: "ok" },
      { name: "insertOne", sql: "db('airdb_reg').collection(\"items\").insertOne({\"name\":\"alpha\",\"amount\":1.5})", expect: "ok" },
      { name: "insertMany", sql: "db('airdb_reg').collection(\"items\").insertMany([{\"name\":\"beta\",\"amount\":2.5},{\"name\":\"gamma\",\"amount\":3.5}])", expect: "ok" },
      { name: "find toArray", sql: "db('airdb_reg').collection(\"items\").find({\"name\":\"alpha\"}).toArray()", expect: "rows" },
      { name: "find without toArray is a clear error", sql: "db('airdb_reg').collection(\"items\").find({})", expect: "error" },
      { name: "updateOne", sql: "db('airdb_reg').collection(\"items\").updateOne({\"name\":\"alpha\"},{$set:{\"amount\":42}})", expect: "ok" },
      { name: "read back", sql: "db('airdb_reg').collection(\"items\").find({\"amount\":42}).toArray()", expect: "rows" },
      { name: "deleteOne", sql: "db('airdb_reg').collection(\"items\").deleteOne({\"name\":\"beta\"})", expect: "ok" },
      { name: "count", sql: "db('airdb_reg').collection(\"items\").countDocuments({})", expect: "number" },
      { name: "semicolon in literal", sql: "db('airdb_reg').collection(\"items\").find({\"name\":\"a;b\"}).toArray()", expect: "rows", min: 0 }
    ],
    cleanup: () => [{ name: "drop", sql: "db('airdb_reg').collection(\"items\").drop()", expect: "ok" }],
    dialect: {},
    foreign: "GET /_cat/indices"
  },
  clickhouse: {
    name: "ClickHouse 24.8",
    module: "src/service/connect/clickHouseConnection.ts",
    export: "ClickHouseConnection",
    dbType: "ClickHouse",
    dialectModule: "src/service/dialect/clickHouseDialect.ts",
    dialectExport: "ClickHouseDialect",
    database: "default",
    table: "airdb_reg",
    node: { host: "127.0.0.1", port: 59331, user: "airdb", password: "airdb", database: "default" },
    steps: () => [
      { name: "select 1", sql: "select 1 as one", expect: "rows" },
      { name: "drop table", sql: "drop table if exists airdb_reg" },
      { name: "create table", sql: "create table airdb_reg (id Int32, name String, amount Float64) engine = MergeTree order by id" },
      { name: "insert", sql: "insert into airdb_reg values (1,'alpha',1.5),(2,'beta',2.5)" },
      { name: "select rows", sql: "select * from airdb_reg order by id", expect: "rows", min: 2 },
      { name: "semicolon in literal", sql: "select ';' as sep", expect: "rows" },
      { name: "update", sql: "alter table airdb_reg update amount = 42.25 where id = 1" },
      { name: "delete", sql: "alter table airdb_reg delete where id = 2" },
      { name: "count", sql: "select count(*) as c from airdb_reg", expect: "rows" }
    ],
    cleanup: () => [{ name: "drop", sql: "drop table if exists airdb_reg" }],
    dialect: {
      showTables: ({ database, dialect }) => ({
        sql: dialect.showTables(database),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      }),
      showColumns: ({ database, table, dialect }) => ({
        sql: dialect.showColumns(database, table),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(c))
      })
    },
    foreign: "GET /_cat/indices"
  },
  etcd: {
    name: "etcd 3.5",
    module: "src/service/connect/etcdConnection.ts",
    export: "EtcdConnection",
    dbType: "Etcd",
    node: { host: "127.0.0.1", port: 59346 },
    steps: () => [
      { name: "put", sql: "put /airdb/config/db postgres:5432", expect: "ok" },
      { name: "get", sql: "get /airdb/config/db", expect: "rows", check: (rows) => rows[0].value === "postgres:5432" },
      { name: "keys under a prefix", sql: "keys /airdb", expect: "rows", check: (rows) => JSON.stringify(rows).includes("/airdb/config/db") },
      { name: "put a second key", sql: "put /airdb/app/name airdb", expect: "ok" },
      { name: "keys again", sql: "keys /airdb", expect: "rows", min: 2 },
      { name: "delete", sql: "del /airdb/app/name", expect: "ok" },
      { name: "deleted key is gone", sql: "get /airdb/app/name", expect: "ok", check: (rows) => rows.length === 0 },
      { name: "a SQL statement is refused clearly", sql: "select 1", expect: "error" },
      { name: "cleanup", sql: "del /airdb/config/db", expect: "ok" }
    ]
  },
  smb: {
    name: "SMB (Samba 4.13)",
    module: "src/service/connect/smbConnection.ts",
    export: "SmbConnection",
    dbType: "SMB",
    node: { host: "127.0.0.1", port: 59445, user: "airdb", password: "airdb", database: "share", domain: "WORKGROUP" },
    // SMB has no query language on purpose, so the steps drive the client the tree drives
    steps: (context) => {
      const call = (client, method, ...args) => new Promise((resolve, reject) => {
        client[method](...args, (error, data) => (error ? reject(error) : resolve(data)));
      });
      const client = () => context.connection.getClient();
      // the tree deletes through this helper, so the suite does too
      const { removeSmbFile } = require("../testSetup").requireTs("src/service/connect/smbConnection.ts");
      return [
        { name: "list the share root", run: async () => `${(await call(client(), "readdir", "", { stats: true })).length} entries` },
        { name: "make a folder", run: () => call(client(), "mkdir", "airdb-reg") },
        { name: "write a file", run: () => call(client(), "writeFile", "airdb-reg/one.txt", "alpha") },
        { name: "write a second file", run: () => call(client(), "writeFile", "airdb-reg/two.txt", "beta") },
        { name: "list the folder", run: async () => {
          const entries = await call(client(), "readdir", "airdb-reg", { stats: true });
          if (entries.length !== 2) {
            throw new Error(`expected 2 entries, got ${entries.length}`);
          }
          return entries.map((entry) => entry.name).sort().join(", ");
        } },
        { name: "read a file back", run: async () => {
          const data = await call(client(), "readFile", "airdb-reg/one.txt");
          if (data.toString() !== "alpha") {
            throw new Error(`expected alpha, got ${data.toString()}`);
          }
          return "alpha";
        } },
        { name: "stat a file", run: async () => {
          const stats = await call(client(), "stat", "airdb-reg/two.txt");
          if (stats.isDirectory() || stats.size !== 4) {
            throw new Error(`unexpected stats: size ${stats.size}, directory ${stats.isDirectory()}`);
          }
          return `${stats.size} bytes`;
        } },
        { name: "stream a file in", run: () => new Promise((resolve, reject) => {
          client().createWriteStream("airdb-reg/three.txt", (error, stream) => {
            if (error) {
              reject(error);
              return;
            }
            let closed = false;
            stream.on("close", () => {
              closed = true;
              resolve("streamed");
            });
            // the client closes the handle twice, and the second close reports a file that is
            // already written and shut
            stream.on("error", (streamError) => (closed || /STATUS_FILE_CLOSED/.test(streamError.message) ? resolve("streamed") : reject(streamError)));
            stream.end("gamma");
          });
        }) },
        { name: "stream it back out", run: () => new Promise((resolve, reject) => {
          client().createReadStream("airdb-reg/three.txt", {}, (error, stream) => {
            if (error) {
              reject(error);
              return;
            }
            const chunks = [];
            stream.on("data", (chunk) => chunks.push(chunk));
            stream.on("end", () => {
              const text = Buffer.concat(chunks).toString();
              if (text !== "gamma") {
                reject(new Error(`expected gamma, got ${text}`));
                return;
              }
              resolve(text);
            });
            stream.on("error", reject);
          });
        }) },
        { name: "a query is refused with a sentence", sql: "select 1", expect: "error" },
        { name: "delete the files", run: async () => {
          for (const name of ["one.txt", "two.txt", "three.txt"]) {
            await removeSmbFile(client(), `airdb-reg/${name}`);
          }
          return "3 files";
        } },
        { name: "delete the folder", run: () => call(client(), "rmdir", "airdb-reg") }
      ];
    },
    cleanup: (context) => [{
      name: "clean up",
      run: async () => {
        const client = context.connection.getClient();
        const { removeSmbFile } = require("../testSetup").requireTs("src/service/connect/smbConnection.ts");
        for (const name of ["one.txt", "two.txt", "three.txt"]) {
          await removeSmbFile(client, `airdb-reg/${name}`).catch(() => null);
        }
        await new Promise((resolve) => client.rmdir("airdb-reg", () => resolve(null)));
      }
    }]
  },
  greenplum: {
    readySeconds: 120,
    name: "Greenplum 6.8",
    module: "src/service/connect/postgreSqlConnection.ts",
    export: "PostgreSqlConnection",
    dbType: "PostgreSQL",
    dialectModule: "src/service/dialect/postgreSqlDialect.ts",
    dialectExport: "PostgreSqlDialect",
    database: "postgres",
    table: "public.gp_items",
    node: { host: "127.0.0.1", port: 59345, user: "gpadmin", password: "", database: "postgres" },
    steps: () => [
      { name: "drop table", sql: "drop table if exists gp_items", expect: "ok" },
      { name: "create table", sql: "create table gp_items (id int primary key, name text, amount numeric)", expect: "ok" },
      { name: "insert", sql: "insert into gp_items (id,name,amount) values (1,'alpha',1.5)", expect: "ok" },
      { name: "insert with bind parameters", sql: "insert into gp_items (id,name,amount) values ($1,$2,$3)", values: [2, "beta", 2.5], expect: "ok" },
      { name: "select rows", sql: "select * from gp_items order by id", expect: "rows", min: 2 },
      { name: "update", sql: "update gp_items set amount = 42.25 where id = 1", expect: "ok" },
      { name: "read back", sql: "select amount from gp_items where id = 1", expect: "rows", check: (rows) => Number(rows[0].amount) === 42.25 },
      { name: "delete", sql: "delete from gp_items where id = 2", expect: "ok" },
      { name: "count", sql: "select count(*)::int as c from gp_items", expect: "rows", check: (rows) => rows[0].c === 1 }
    ],
    cleanup: () => [{ name: "drop", sql: "drop table if exists gp_items", expect: "ok" }],
    dialect: {
      showDatabases: ({ dialect }) => ({ sql: dialect.showDatabases(), check: (rows) => JSON.stringify(rows).includes("testdb") }),
      showTables: ({ database, dialect }) => ({
        sql: dialect.showTables(database),
        check: (rows) => JSON.stringify(rows).includes("gp_items")
      }),
      showColumns: ({ database, dialect }) => ({
        sql: dialect.showColumns(database, "gp_items"),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(c))
      })
    }
  },
  scylla: {
    readySeconds: 150,
    name: "ScyllaDB 6.2",
    module: "src/service/connect/cassandraConnection.ts",
    export: "CassandraConnection",
    dbType: "Cassandra",
    dialectModule: "src/service/dialect/cassandraDialect.ts",
    dialectExport: "CassandraDialect",
    database: "airdb_scy",
    table: "airdb_scy.items",
    node: { host: "127.0.0.1", port: 59344, localDataCenter: "datacenter1" },
    steps: () => [
      { name: "drop keyspace", sql: "drop keyspace if exists airdb_scy", expect: "ok" },
      { name: "create keyspace", sql: "create keyspace if not exists airdb_scy with replication = {'class':'SimpleStrategy','replication_factor':1}", expect: "ok" },
      { name: "create table", sql: "create table airdb_scy.items (id int primary key, name text, amount double, tags list<text>, attrs map<text,int>)", expect: "ok" },
      { name: "insert", sql: "insert into airdb_scy.items (id,name,amount,tags,attrs) values (1,'alpha',1.5,['a','b'],{'x':1})", expect: "ok" },
      { name: "insert with bind parameters", sql: "insert into airdb_scy.items (id,name,amount) values (?,?,?)", values: [2, "beta", 2.5], expect: "ok" },
      { name: "select rows", sql: "select * from airdb_scy.items", expect: "rows", min: 2 },
      { name: "collections read back", sql: "select tags, attrs from airdb_scy.items where id = 1", expect: "rows", check: (rows) => rows[0].tags.join(",") === "a,b" && rows[0].attrs.x === 1 },
      { name: "update", sql: "update airdb_scy.items set amount = 42.25 where id = 1", expect: "ok" },
      { name: "read back", sql: "select amount from airdb_scy.items where id = 1", expect: "rows", check: (rows) => Number(rows[0].amount) === 42.25 },
      { name: "batch is one statement", sql: "BEGIN BATCH\ninsert into airdb_scy.items (id,name) values (10,'x');\ninsert into airdb_scy.items (id,name) values (11,'y');\nAPPLY BATCH;", expect: "ok" },
      { name: "batch wrote both rows", sql: "select count(*) as c from airdb_scy.items", expect: "rows", check: (rows) => String(rows[0].c) === "4" },
      { name: "counter table", sql: "create table airdb_scy.hits (id int primary key, n counter)", expect: "ok" },
      { name: "counter increment", sql: "update airdb_scy.hits set n = n + 1 where id = 1", expect: "ok" },
      { name: "counter read", sql: "select n from airdb_scy.hits where id = 1", expect: "rows", check: (rows) => String(rows[0].n) === "1" },
      { name: "delete", sql: "delete from airdb_scy.items where id = 2", expect: "ok" },
      { name: "count", sql: "select count(*) as c from airdb_scy.items", expect: "rows" }
    ],
    cleanup: () => [{ name: "drop", sql: "drop keyspace if exists airdb_scy", expect: "ok" }],
    dialect: {
      showTables: ({ database, dialect }) => ({
        sql: dialect.showTables(database),
        check: (rows) => JSON.stringify(rows).includes("items")
      }),
      showColumns: ({ database, dialect }) => ({
        sql: dialect.showColumns(database, "items"),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(c))
      })
    }
  },
  cassandra41: {
    readySeconds: 150,
    name: "Cassandra 4.1",
    module: "src/service/connect/cassandraConnection.ts",
    export: "CassandraConnection",
    dbType: "Cassandra",
    dialectModule: "src/service/dialect/cassandraDialect.ts",
    dialectExport: "CassandraDialect",
    database: "airdb_reg",
    table: "airdb_reg.items",
    node: { host: "127.0.0.1", port: 59341, localDataCenter: "datacenter1" },
    steps: () => [
      { name: "drop keyspace", sql: "drop keyspace if exists airdb_reg", expect: "ok" },
      { name: "create keyspace", sql: "create keyspace if not exists airdb_reg with replication = {'class':'SimpleStrategy','replication_factor':1}", expect: "ok" },
      { name: "create table", sql: "create table airdb_reg.items (id int primary key, name text, amount double)", expect: "ok" },
      { name: "insert", sql: "insert into airdb_reg.items (id, name, amount) values (1,'alpha',1.5)", expect: "ok" },
      { name: "insert second", sql: "insert into airdb_reg.items (id, name, amount) values (2,'beta',2.5)", expect: "ok" },
      { name: "select rows", sql: "select * from airdb_reg.items", expect: "rows", min: 2 },
      { name: "semicolon in literal", sql: "insert into airdb_reg.items (id, name, amount) values (3,'a;b',3.5)", expect: "ok" },
      { name: "literal kept whole", sql: "select name from airdb_reg.items where id = 3", expect: "rows" },
      { name: "update", sql: "update airdb_reg.items set amount = 42.25 where id = 1", expect: "ok" },
      { name: "read back", sql: "select amount from airdb_reg.items where id = 1", expect: "rows" },
      { name: "delete", sql: "delete from airdb_reg.items where id = 2", expect: "ok" },
      { name: "count", sql: "select count(*) as c from airdb_reg.items", expect: "rows" }
    ],
    cleanup: () => [{ name: "drop", sql: "drop keyspace if exists airdb_reg", expect: "ok" }],
    dialect: {
      showTables: ({ database, dialect }) => ({
        sql: dialect.showTables(database),
        check: (rows) => JSON.stringify(rows).includes("items")
      }),
      showColumns: ({ database, dialect }) => ({
        sql: dialect.showColumns(database, "items"),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(c))
      })
    },
    foreign: "GET /_cat/indices"
  },
  tdengine: {
    name: "TDengine 3.3",
    module: "src/service/connect/tdengineConnection.ts",
    export: "TDengineConnection",
    dbType: "TDengine",
    dialectModule: "src/service/dialect/tdengineDialect.ts",
    dialectExport: "TDengineDialect",
    database: "airdb_reg",
    table: "airdb_reg.meters",
    node: { host: "127.0.0.1", port: 59352, user: "root", password: "taosdata" },
    steps: () => [
      { name: "select 1", sql: "select 1 as one", expect: "rows" },
      { name: "drop database", sql: "drop database if exists airdb_reg", expect: "ok" },
      { name: "create database", sql: "create database airdb_reg", expect: "ok" },
      { name: "create table", sql: "create table airdb_reg.meters (ts timestamp, current double, name varchar(20))", expect: "ok" },
      { name: "insert", sql: "insert into airdb_reg.meters values (now, 1.5, 'alpha')", expect: "ok" },
      { name: "select rows", sql: "select * from airdb_reg.meters", expect: "rows" },
      { name: "semicolon in literal", sql: "insert into airdb_reg.meters values (now, 2.5, 'a;b')", expect: "ok" },
      { name: "count", sql: "select count(*) as c from airdb_reg.meters", expect: "rows" }
    ],
    cleanup: () => [{ name: "drop", sql: "drop database if exists airdb_reg", expect: "ok" }],
    dialect: {
      showTables: ({ database, dialect }) => ({
        sql: dialect.showTables(database),
        check: (rows) => JSON.stringify(rows).includes("meters")
      }),
      showColumns: ({ database, dialect }) => ({
        sql: dialect.showColumns(database, "meters"),
        check: (rows) => ["ts", "current", "name"].every((c) => JSON.stringify(rows).includes(c))
      })
    },
    foreign: "GET /_cat/indices"
  },
  neo4j44: {
    name: "Neo4j 4.4",
    module: "src/service/connect/neo4jConnection.ts",
    export: "Neo4jConnection",
    dbType: "Neo4j",
    dialectModule: "src/service/dialect/sqlDialect.ts",
    dialectExport: "SqlDialect",
    database: "neo4j",
    table: "AirDBReg",
    node: { host: "127.0.0.1", port: 59362, user: "neo4j", password: "airdbpass", database: "neo4j" },
    steps: () => [
      { name: "clean", sql: "MATCH (n:AirDBReg) DETACH DELETE n", expect: "ok" },
      { name: "create node", sql: "CREATE (n:AirDBReg {name:'alpha', amount:1.5}) RETURN n", expect: "rows" },
      { name: "create second", sql: "CREATE (n:AirDBReg {name:'beta', amount:2.5})", expect: "ok" },
      { name: "match", sql: "MATCH (n:AirDBReg) RETURN n.name AS name, n.amount AS amount ORDER BY name", expect: "rows", min: 2 },
      { name: "update", sql: "MATCH (n:AirDBReg {name:'alpha'}) SET n.amount = 42.25 RETURN n.amount AS amount", expect: "rows" },
      { name: "read back", sql: "MATCH (n:AirDBReg {name:'alpha'}) RETURN n.amount AS amount", expect: "rows" },
      { name: "semicolon in literal", sql: "CREATE (n:AirDBReg {name:'a;b'}) RETURN n.name AS name", expect: "rows" },
      { name: "delete", sql: "MATCH (n:AirDBReg {name:'beta'}) DELETE n", expect: "ok" },
      { name: "count", sql: "MATCH (n:AirDBReg) RETURN count(n) AS c", expect: "rows" }
    ],
    cleanup: () => [{ name: "drop", sql: "MATCH (n:AirDBReg) DETACH DELETE n", expect: "ok" }],
    dialect: {},
    foreign: "GET /_cat/indices"
  },
  oracle23: {
    readySeconds: 180,
    name: "Oracle Free 23",
    module: "src/service/connect/oracleConnection.ts",
    export: "OracleConnection",
    dbType: "Oracle",
    dialectModule: "src/service/dialect/oracleDialect.ts",
    dialectExport: "OracleDialect",
    database: "FREEPDB1",
    table: "AIRDB_REG",
    node: { host: "127.0.0.1", port: 59371, user: "airdb", password: "airdb", database: "FREEPDB1" },
    steps: () => [
      { name: "select 1", sql: "select 1 as one from dual", expect: "rows" },
      { name: "drop table", sql: "begin execute immediate 'drop table airdb_reg'; exception when others then null; end;", expect: "ok" },
      { name: "create table", sql: "create table airdb_reg (id number primary key, name varchar2(50), amount number(10,2))", expect: "ok" },
      { name: "insert", sql: "insert into airdb_reg values (1,'alpha',1.5)", expect: "ok" },
      { name: "insert second", sql: "insert into airdb_reg values (2,'beta',2.5)", expect: "ok" },
      { name: "select rows", sql: "select * from airdb_reg order by id", expect: "rows", min: 2 },
      { name: "semicolon in literal", sql: "select q'[a;b]' as sep from dual", expect: "rows" },
      { name: "update", sql: "update airdb_reg set amount = 42.25 where id = 1", expect: "ok" },
      { name: "read back", sql: "select amount from airdb_reg where id = 1", expect: "rows" },
      { name: "delete", sql: "delete from airdb_reg where id = 2", expect: "ok" },
      { name: "count", sql: "select count(*) as c from airdb_reg", expect: "rows" }
    ],
    cleanup: () => [{ name: "drop", sql: "drop table airdb_reg", expect: "ok" }],
    dialect: {
      showTables: ({ dialect }) => ({
        sql: dialect.showTables("AIRDB"),
        check: (rows) => JSON.stringify(rows).toUpperCase().includes("AIRDB_REG")
      }),
      showColumns: ({ dialect }) => ({
        sql: dialect.showColumns("AIRDB", "AIRDB_REG"),
        check: (rows) => ["ID", "NAME", "AMOUNT"].every((c) => JSON.stringify(rows).toUpperCase().includes(c))
      })
    },
    foreign: "GET /_cat/indices"
  },
  redis6: {
    name: "Redis 6.2",
    module: "src/service/connect/redisConnection.ts",
    export: "RedisConnection",
    dbType: "Redis",
    dialectModule: "src/service/dialect/sqlDialect.ts",
    dialectExport: "SqlDialect",
    database: "0",
    table: "airdb:reg",
    node: { host: "127.0.0.1", port: 59391, database: "0" },
    steps: () => [
      { name: "flush", sql: "flushdb", expect: "ok" },
      { name: "set", sql: "set airdb:reg alpha", expect: "ok" },
      { name: "get", sql: "get airdb:reg", expect: "rows" },
      { name: "type", sql: "type airdb:reg", expect: "rows" },
      { name: "expire", sql: "expire airdb:reg 100", expect: "ok" },
      { name: "ttl", sql: "ttl airdb:reg", expect: "rows" },
      { name: "hset", sql: "hset airdb:hash f1 v1 f2 v2", expect: "ok" },
      { name: "hgetall", sql: "hgetall airdb:hash", expect: "rows" },
      { name: "lpush", sql: "lpush airdb:list a b c", expect: "ok" },
      { name: "lrange", sql: "lrange airdb:list 0 -1", expect: "rows" },
      { name: "sadd", sql: "sadd airdb:set x y", expect: "ok" },
      { name: "smembers", sql: "smembers airdb:set", expect: "rows" },
      { name: "scan", sql: "scan 0 count 100", expect: "rows" },
      { name: "dbsize", sql: "dbsize", expect: "rows" },
      { name: "del", sql: "del airdb:reg", expect: "ok" }
    ],
    cleanup: () => [{ name: "flush", sql: "flushdb", expect: "ok" }],
    dialect: {},
    foreign: "SELECT * FROM t"
  },
  redis7: {
    name: "Redis 7.4",
    module: "src/service/connect/redisConnection.ts",
    export: "RedisConnection",
    dbType: "Redis",
    dialectModule: "src/service/dialect/sqlDialect.ts",
    dialectExport: "SqlDialect",
    database: "0",
    table: "airdb:reg",
    node: { host: "127.0.0.1", port: 59392, database: "0" },
    steps: () => [
      { name: "flush", sql: "flushdb", expect: "ok" },
      { name: "set", sql: "set airdb:reg alpha", expect: "ok" },
      { name: "get", sql: "get airdb:reg", expect: "rows" },
      { name: "type", sql: "type airdb:reg", expect: "rows" },
      { name: "expire", sql: "expire airdb:reg 100", expect: "ok" },
      { name: "ttl", sql: "ttl airdb:reg", expect: "rows" },
      { name: "hset", sql: "hset airdb:hash f1 v1 f2 v2", expect: "ok" },
      { name: "hgetall", sql: "hgetall airdb:hash", expect: "rows" },
      { name: "lpush", sql: "lpush airdb:list a b c", expect: "ok" },
      { name: "lrange", sql: "lrange airdb:list 0 -1", expect: "rows" },
      { name: "sadd", sql: "sadd airdb:set x y", expect: "ok" },
      { name: "smembers", sql: "smembers airdb:set", expect: "rows" },
      { name: "scan", sql: "scan 0 count 100", expect: "rows" },
      { name: "dbsize", sql: "dbsize", expect: "rows" },
      { name: "del", sql: "del airdb:reg", expect: "ok" }
    ],
    cleanup: () => [{ name: "flush", sql: "flushdb", expect: "ok" }],
    dialect: {},
    foreign: "SELECT * FROM t"
  },
  valkey8: {
    name: "Valkey 8.1",
    module: "src/service/connect/redisConnection.ts",
    export: "RedisConnection",
    dbType: "Redis",
    dialectModule: "src/service/dialect/sqlDialect.ts",
    dialectExport: "SqlDialect",
    database: "0",
    table: "airdb:reg",
    node: { host: "127.0.0.1", port: 59393, database: "0" },
    steps: () => [
      { name: "flush", sql: "flushdb", expect: "ok" },
      { name: "set", sql: "set airdb:reg alpha", expect: "ok" },
      { name: "get", sql: "get airdb:reg", expect: "rows" },
      { name: "type", sql: "type airdb:reg", expect: "rows" },
      { name: "expire", sql: "expire airdb:reg 100", expect: "ok" },
      { name: "ttl", sql: "ttl airdb:reg", expect: "rows" },
      { name: "hset", sql: "hset airdb:hash f1 v1 f2 v2", expect: "ok" },
      { name: "hgetall", sql: "hgetall airdb:hash", expect: "rows" },
      { name: "lpush", sql: "lpush airdb:list a b c", expect: "ok" },
      { name: "lrange", sql: "lrange airdb:list 0 -1", expect: "rows" },
      { name: "sadd", sql: "sadd airdb:set x y", expect: "ok" },
      { name: "smembers", sql: "smembers airdb:set", expect: "rows" },
      { name: "scan", sql: "scan 0 count 100", expect: "rows" },
      { name: "dbsize", sql: "dbsize", expect: "rows" },
      { name: "del", sql: "del airdb:reg", expect: "ok" }
    ],
    cleanup: () => [{ name: "flush", sql: "flushdb", expect: "ok" }],
    dialect: {},
    foreign: "SELECT * FROM t"
  },
  sqlite: {
    name: "SQLite 3",
    module: "src/service/connect/sqliteConnection.ts",
    export: "SqliteConnection",
    dbType: "SQLite",
    dialectModule: "src/service/dialect/sqliteDialect.ts",
    dialectExport: "SqliTeDialect",
    database: "main",
    table: "airdb_reg",
    node: { dbPath: require("path").join(__dirname, ".tmp", "sqlite.db") },
    steps: sqlCrud("airdb_reg", {
      create: (t) => `create table ${t} (id integer primary key, name text, amount real)`,
      insert: (t) => `insert into ${t} values (1,'alpha',1.5),(2,'beta',2.5)`,
      update: (t) => `update ${t} set amount = 42.25 where id = 1`,
      delete: (t) => `delete from ${t} where id = 2`,
      count: (t) => `select count(*) as c from ${t}`
    }),
    cleanup: () => [{ name: "drop", sql: "drop table if exists airdb_reg" }],
    dialect: {
      showTables: ({ dialect }) => ({
        sql: dialect.showTables("main"),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      })
    },
    foreign: "GET /_cat/indices"
  },
  duckdb: {
    name: "DuckDB",
    module: "src/service/connect/duckdbConnection.ts",
    export: "DuckDBConnection",
    dbType: "DuckDB",
    dialectModule: "src/service/dialect/duckdbDialect.ts",
    dialectExport: "DuckDBDialect",
    database: "main",
    table: "airdb_reg",
    node: { dbPath: require("path").join(__dirname, ".tmp", "duckdb.db") },
    steps: sqlCrud("airdb_reg", {
      create: (t) => `create table ${t} (id integer primary key, name varchar, amount double)`,
      insert: (t) => `insert into ${t} values (1,'alpha',1.5),(2,'beta',2.5)`,
      update: (t) => `update ${t} set amount = 42.25 where id = 1`,
      delete: (t) => `delete from ${t} where id = 2`,
      count: (t) => `select count(*) as c from ${t}`
    }),
    cleanup: () => [{ name: "drop", sql: "drop table if exists airdb_reg" }],
    dialect: {
      showTables: ({ dialect }) => ({
        sql: dialect.showTables("main"),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      })
    },
    foreign: "GET /_cat/indices"
  },
  mssql2022: {
    name: "SQL Server 2022",
    module: "src/service/connect/mssqlConnection.ts",
    export: "MSSqlConnnection",
    dbType: "SqlServer",
    dialectModule: "src/service/dialect/mssqlDialect.ts",
    dialectExport: "MssqlDialect",
    database: "master",
    table: "airdb_reg",
    diff: { schema: "dbo", typeMarker: "varchar" },
    node: { host: "127.0.0.1", port: 59381, user: "sa", password: "AirDBpass1!", database: "master", encrypt: true, sslVerify: false },
    steps: (ctx) => [
      { name: "select 1", sql: "select 1 as one", expect: "rows" },
      { name: "drop table", sql: "if object_id('airdb_reg') is not null drop table airdb_reg" },
      { name: "create table", sql: "create table airdb_reg (id int primary key, name nvarchar(50), amount decimal(10,2))" },
      { name: "SQL Server transaction ownership", run: sqlServerTransactions },
      { name: "SQL Server first script connection loss", run: sqlServerInterruptedScript },
      { name: "insert", sql: "insert into airdb_reg values (1,N'alpha',1.5),(2,N'beta',2.5)" },
      { name: "select rows", sql: "select * from airdb_reg order by id", expect: "rows", min: 2 },
      { name: "semicolon in literal", sql: "select N'a;b' as sep", expect: "rows" },
      { name: "update", sql: "update airdb_reg set amount = 42.25 where id = 1" },
      { name: "read back", sql: "select amount from airdb_reg where id = 1", expect: "rows" },
      { name: "delete", sql: "delete from airdb_reg where id = 2" },
      { name: "count", sql: "select count(*) as c from airdb_reg", expect: "rows" },
      ...affectedRowsSteps("airdb_reg"),
      ...structDiffSteps(ctx)
    ],
    cleanup: () => [{ name: "drop", sql: "drop table airdb_reg" },
        ...["airdb_diff_a", "airdb_diff_extra", "airdb_diff_new"].map((t) => ({ name: `drop ${t}`, sql: `if object_id('${t}') is not null drop table ${t}` }))],
    dialect: {
      showTables: ({ dialect }) => ({
        sql: dialect.showTables("dbo"),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      }),
      showColumns: ({ dialect }) => ({
        sql: dialect.showColumns("dbo", "airdb_reg"),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(c))
      })
    },
    foreign: "GET /_cat/indices"
  },
  pg17: {
    name: "PostgreSQL 17",
    module: "src/service/connect/postgreSqlConnection.ts",
    export: "PostgreSqlConnection",
    dbType: "PostgreSQL",
    dialectModule: "src/service/dialect/postgreSqlDialect.ts",
    dialectExport: "PostgreSqlDialect",
    database: "airdb",
    table: "public.airdb_reg",
    diff: { schema: "public", typeMarker: "character varying" },
    node: { host: "127.0.0.1", port: 59311, user: "airdb", password: "airdb", database: "airdb" },
    cleanup: (t2) => [{ name: "drop", sql: `drop table if exists ${t2.table}` },
        ...["airdb_diff_a", "airdb_diff_extra", "airdb_diff_new"].map((t) => ({ name: `drop ${t}`, sql: `drop table if exists ${t}` }))],
    steps: (ctx) => [...sqlCrud("public.airdb_reg", {
      create: (t) => `create table ${t} (id int primary key, name varchar(50), amount numeric(10,2))`,
      insert: (t) => `insert into ${t} values (1,'alpha',1.5),(2,'beta',2.5)`,
      update: (t) => `update ${t} set amount = 42.25 where id = 1`,
      delete: (t) => `delete from ${t} where id = 2`,
      count: (t) => `select count(*) as c from ${t}`
    })(ctx), ...affectedRowsSteps("public.airdb_reg"),
      { name: "insert returning id", sql: "insert into public.airdb_reg values (3,'third',3) returning id",
        check: rows => Array.isArray(rows) && rows.length === 1 && rows[0].id === 3 },
      { name: "select from update returning", sql: "with changed as (update public.airdb_reg set amount=4 where id=3 returning id) select * from changed",
        check: rows => Array.isArray(rows) && rows.length === 1 && rows[0].id === 3 },
      { name: "empty returning keeps integer field", async run({ connection }) {
        const assert = require("node:assert/strict");
        const sql = "update public.airdb_reg set amount=0 where id=0 returning id";
        const result = await new Promise((resolve, reject) => connection.query(sql, (error, rows, fields, total, snapshot) =>
          error ? reject(error) : resolve({ rows, fields, total, snapshot })));
        assert.deepEqual(result.rows, []);
        assert.equal(result.fields[0].name, "id");
        assert.equal(result.fields[0].dataTypeID, 23);
        assert.equal(result.total, 0);
        assert.equal(result.snapshot, true);
      } },
      { name: "mixed write and returning alias", sql: 'update public.airdb_reg set amount=5 where id=3; delete from public.airdb_reg where id=3 returning id as "affectedRows"',
        check: rows => rows[0].affectedRows === 1 && Array.isArray(rows[1]) && rows[1][0].affectedRows === 3 },
      ...structDiffSteps(ctx)],
    dialect: {
      showSchemas: ({ dialect }) => ({
        sql: dialect.showSchemas(),
        check: (rows) => JSON.stringify(rows).includes("public")
      }),
      showTables: ({ dialect }) => ({
        sql: dialect.showTables("public"),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      }),
      showColumns: ({ dialect }) => ({
        sql: dialect.showColumns("public", "airdb_reg"),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(`"${c}"`))
      }),
      countSql: ({ dialect }) => ({
        sql: dialect.countSql("public", "airdb_reg"),
        check: (rows) => Array.isArray(rows) && rows.length === 1
      })
    },
    foreign: "db('airdb').collection('x').find()"
  },
  pg13: {
    name: "PostgreSQL 13",
    module: "src/service/connect/postgreSqlConnection.ts",
    export: "PostgreSqlConnection",
    dbType: "PostgreSQL",
    dialectModule: "src/service/dialect/postgreSqlDialect.ts",
    dialectExport: "PostgreSqlDialect",
    database: "airdb",
    table: "public.airdb_reg",
    node: { host: "127.0.0.1", port: 59313, user: "airdb", password: "airdb", database: "airdb" },
    cleanup: (t2) => [{ name: "drop", sql: `drop table if exists ${t2.table}` }],
    steps: sqlCrud("public.airdb_reg", {
      create: (t) => `create table ${t} (id int primary key, name varchar(50), amount numeric(10,2))`,
      insert: (t) => `insert into ${t} values (1,'alpha',1.5),(2,'beta',2.5)`,
      update: (t) => `update ${t} set amount = 42.25 where id = 1`,
      delete: (t) => `delete from ${t} where id = 2`,
      count: (t) => `select count(*) as c from ${t}`
    }),
    dialect: {
      showSchemas: ({ dialect }) => ({
        sql: dialect.showSchemas(),
        check: (rows) => JSON.stringify(rows).includes("public")
      }),
      showTables: ({ dialect }) => ({
        sql: dialect.showTables("public"),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      }),
      showColumns: ({ dialect }) => ({
        sql: dialect.showColumns("public", "airdb_reg"),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(`"${c}"`))
      }),
      countSql: ({ dialect }) => ({
        sql: dialect.countSql("public", "airdb_reg"),
        check: (rows) => Array.isArray(rows) && rows.length === 1
      })
    },
    foreign: "db('airdb').collection('x').find()"
  },
  pg16: {
    name: "PostgreSQL 16",
    module: "src/service/connect/postgreSqlConnection.ts",
    export: "PostgreSqlConnection",
    dbType: "PostgreSQL",
    dialectModule: "src/service/dialect/postgreSqlDialect.ts",
    dialectExport: "PostgreSqlDialect",
    database: "airdb",
    table: "public.airdb_reg",
    node: { host: "127.0.0.1", port: 59312, user: "airdb", password: "airdb", database: "airdb" },
    cleanup: (t2) => [{ name: "drop", sql: `drop table if exists ${t2.table}` }],
    steps: sqlCrud("public.airdb_reg", {
      create: (t) => `create table ${t} (id int primary key, name varchar(50), amount numeric(10,2))`,
      insert: (t) => `insert into ${t} values (1,'alpha',1.5),(2,'beta',2.5)`,
      update: (t) => `update ${t} set amount = 42.25 where id = 1`,
      delete: (t) => `delete from ${t} where id = 2`,
      count: (t) => `select count(*) as c from ${t}`
    }),
    dialect: {
      showSchemas: ({ dialect }) => ({
        sql: dialect.showSchemas(),
        check: (rows) => JSON.stringify(rows).includes("public")
      }),
      showTables: ({ dialect }) => ({
        sql: dialect.showTables("public"),
        check: (rows) => JSON.stringify(rows).includes("airdb_reg")
      }),
      showColumns: ({ dialect }) => ({
        sql: dialect.showColumns("public", "airdb_reg"),
        check: (rows) => ["id", "name", "amount"].every((c) => JSON.stringify(rows).includes(`"${c}"`))
      }),
      countSql: ({ dialect }) => ({
        sql: dialect.countSql("public", "airdb_reg"),
        check: (rows) => Array.isArray(rows) && rows.length === 1
      })
    },
    foreign: "db('airdb').collection('x').find()"
  }
};
