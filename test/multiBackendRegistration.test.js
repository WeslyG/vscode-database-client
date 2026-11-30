const assert = require("assert");
const fs = require("fs");
const path = require("path");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

const pkg = JSON.parse(read("package.json"));
assert.ok(pkg.dependencies["@clickhouse/client"], "@clickhouse/client dependency registered");
assert.ok(pkg.dependencies.duckdb, "duckdb dependency registered");
assert.ok(pkg.dependencies.amqplib, "amqplib dependency registered");

const webpackConfig = read("webpack.config.js");
assert.match(webpackConfig, /'@clickhouse\/client':\s*'commonjs @clickhouse\/client'/);
assert.match(webpackConfig, /duckdb:\s*'commonjs duckdb'/);
assert.match(webpackConfig, /amqplib:\s*'commonjs amqplib'/);

const vscodeIgnore = read(".vscodeignore");
assert.match(vscodeIgnore, /node_modules\/\*/);
assert.match(vscodeIgnore, /!node_modules\/@clickhouse\/client\/\*\*/);
assert.match(vscodeIgnore, /!node_modules\/@clickhouse\/client-common\/\*\*/);
assert.match(vscodeIgnore, /!node_modules\/duckdb\/\*\*/);
assert.match(vscodeIgnore, /!node_modules\/@mapbox\/node-pre-gyp\/\*\*/);
assert.match(vscodeIgnore, /!node_modules\/amqplib\/\*\*/);

const constants = read("src/common/constants.ts");
assert.match(constants, /CLICKHOUSE\s*=\s*"ClickHouse"/);
assert.match(constants, /DUCKDB\s*=\s*"DuckDB"/);
assert.match(constants, /RABBITMQ\s*=\s*"RabbitMQ"/);
assert.match(constants, /RABBITMQ_CONNECTION\s*=\s*"rabbitmqConnection"/);
assert.match(constants, /RABBITMQ_QUEUE\s*=\s*"rabbitmqQueue"/);

const registry = read("src/service/databaseTypes.ts");
assert.match(registry, /ClickHouseConnection/);
assert.match(registry, /DuckDBConnection/);
assert.match(registry, /RabbitMQConnection/);
assert.match(registry, /[DatabaseType\.CLICKHOUSE]:[\s\S]*new ClickHouseConnection/);
assert.match(registry, /[DatabaseType\.DUCKDB]:[\s\S]*new DuckDBConnection/);
assert.match(registry, /[DatabaseType\.RABBITMQ]:[\s\S]*new RabbitMQConnection/);

assert.match(registry, /ClickHouseDialect/);
assert.match(registry, /DuckDBDialect/);
assert.match(registry, /[DatabaseType\.CLICKHOUSE]:[\s\S]*new ClickHouseDialect/);
assert.match(registry, /[DatabaseType\.DUCKDB]:[\s\S]*new DuckDBDialect/);
assert.match(registry, /[DatabaseType\.CLICKHOUSE]:[\s\S]*new PostgreSqlPageService/);
assert.match(registry, /[DatabaseType\.DUCKDB]:[\s\S]*new PostgreSqlPageService/);

const treeProvider = read("src/provider/nodeFactory.ts");
assert.match(treeProvider, /RabbitMQConnectionNode/);
assert.match(treeProvider, /DatabaseType\.RABBITMQ/);
assert.match(treeProvider, /new RabbitMQConnectionNode/);
assert.match(read("src/provider/treeDataProvider.ts"), /DatabaseType\.SQLITE \|\| cNode\.dbType == DatabaseType\.DUCKDB/);

const connectionNode = read("src/model/database/connectionNode.ts");
assert.match(connectionNode, /this\.dbType == DatabaseType\.DUCKDB[\s\S]*this\.label = this\.dbPath/);
// the icons moved to the type registry
assert.match(registry, /icon\/duckdb\.svg/);
assert.match(registry, /icon\/clickhouse\.svg/);
assert.match(connectionNode, /DatabaseType\.SQLITE \|\| this\.dbType == DatabaseType\.DUCKDB/);
assert.match(connectionNode, /this\.dbType != DatabaseType\.CLICKHOUSE/);
assert.match(connectionNode, /DatabaseType\.CASSANDRA\)[\s\S]*\? databaseNode\.schema/);

console.log("multiBackendRegistration tests passed");
