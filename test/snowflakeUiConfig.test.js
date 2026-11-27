const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

const connect = readConnectSource();
const component = read("src/vue/connect/component/Snowflake.vue");

assert.match(connect, /import Snowflake from "\.\/component\/Snowflake\.vue"/);
assert.match(connect, /<Snowflake\s+v-else-if="connectionOption\.dbType == 'Snowflake'"/);
assert.match(connect, /components:\s*\{[\s\S]*Snowflake/);
assert.match(connect, /Snowflake:\s*\{[\s\S]*icon: require\("@\/\.\.\/resources\/icon\/snowflake\.svg"\)/);
assert.match(connect, /'Snowflake'[^\]]*'Redshift'|'ClickHouse'[^\]]*'Snowflake'/);
assert.match(connect, /\[[^\]]*'Redshift'[^\]]*'Snowflake'[^\]]*\]\.includes\(connectionOption\.dbType\)/);
assert.match(readConnectSource.defaults(), /Snowflake:[\s\S]*?account: ""[\s\S]*?host: ""[\s\S]*?port: 443[\s\S]*?user: ""[\s\S]*?schema: "PUBLIC"[\s\S]*?warehouse: ""[\s\S]*?role: ""[\s\S]*?authenticator: "SNOWFLAKE"[\s\S]*?useSSL: true[\s\S]*?connectTimeout: 5000[\s\S]*?requestTimeout: 10000/);

assert.match(component, /Account/);
assert.match(component, /Warehouse/);
assert.match(component, /Authenticator/);
assert.match(component, /v-model="connectionOption\.account"/);
assert.match(component, /v-model="connectionOption\.warehouse"/);
assert.match(component, /v-model="connectionOption\.authenticator"/);

const logo = read("resources/icon/snowflake.svg");
assert.match(logo, /<svg/);
assert.match(logo, /Snowflake/);

console.log("snowflakeUiConfig tests passed");
