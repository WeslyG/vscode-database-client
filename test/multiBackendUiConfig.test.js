const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

const connect = readConnectSource();

assert.match(connect, /import DuckDB from "\.\/component\/DuckDB\.vue"/);
assert.match(connect, /import RabbitMQ from "\.\/component\/RabbitMQ\.vue"/);
assert.match(connect, /components: \{[\s\S]*DuckDB[\s\S]*RabbitMQ/);

assert.match(connect, /ClickHouse:\s*\{[\s\S]*icon: require\("@\/\.\.\/resources\/icon\/clickhouse\.svg"\)/);
assert.match(connect, /DuckDB:\s*\{[\s\S]*icon: require\("@\/\.\.\/resources\/icon\/duckdb\.svg"\)/);
assert.match(connect, /RabbitMQ:\s*\{[\s\S]*icon: require\("@\/\.\.\/resources\/icon\/rabbitmq\.svg"\)/);
assert.match(readConnectSource.groups(), /'ClickHouse'[\s\S]*?'DuckDB'[\s\S]*?'RabbitMQ'/);

assert.match(connect, /<RabbitMQ\s+v-else-if="connectionOption\.dbType == 'RabbitMQ'"/);
assert.match(connect, /<DuckDB[\s\S]*v-else-if="connectionOption\.dbType == 'DuckDB'"[\s\S]*@choose="choose\('duckdb'\)"/);
assert.match(connect, /case "duckdb":[\s\S]*filters\["DuckDB"\] = \["duckdb", "db"\]/);
assert.match(connect, /connectionOption\.dbType != 'DuckDB'/);
assert.match(connect, /\[[^\]]*'ClickHouse'[^\]]*'RabbitMQ'[^\]]*\]\.includes\(connectionOption\.dbType\)/);

assert.match(readConnectSource.defaults(), /ClickHouse:[\s\S]*?user: "default"[\s\S]*?port: 8123[\s\S]*?database: "default"/);
assert.match(readConnectSource.defaults(), /DuckDB:[\s\S]*?port: null[\s\S]*?dbPath: ""/);
assert.match(readConnectSource.defaults(), /RabbitMQ:[\s\S]*?user: "guest"[\s\S]*?port: 5672[\s\S]*?managementPort: 15672/);

const duckdb = read("src/vue/connect/component/DuckDB.vue");
assert.match(duckdb, /Database File/);
assert.match(duckdb, /connectionOption\.dbPath/);
assert.match(duckdb, /\$emit\('choose', 'duckdb'\)/);

const rabbitmq = read("src/vue/connect/component/RabbitMQ.vue");
assert.match(rabbitmq, /AMQP Port/);
assert.match(rabbitmq, /Management Port/);
assert.match(rabbitmq, /connectionOption\.managementPort/);
assert.match(rabbitmq, /connectionOption\.vhost/);
assert.match(rabbitmq, /connectionOption\.database = value/);

console.log("multiBackendUiConfig tests passed");
