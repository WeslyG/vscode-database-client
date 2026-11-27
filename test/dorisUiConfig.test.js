const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

const connect = readConnectSource();

assert.match(connect, /Doris:\s*\{[\s\S]*icon: require\("@\/\.\.\/resources\/icon\/doris\.svg"\)/);
// the rebuilt form groups every type into databaseGroups[].items
const supportDatabases = Array.from(connect.matchAll(/items:\s*\[([^\]]*)\]/g))
  .flatMap((block) => Array.from(block[1].matchAll(/["']([^"']+)["']/g)).map((match) => match[1]));
assert(supportDatabases.includes("Doris"));
assert(
  supportDatabases.indexOf("ClickHouse") < supportDatabases.indexOf("Doris"),
  "Doris should be listed after ClickHouse"
);
assert(
  supportDatabases.indexOf("Doris") < supportDatabases.indexOf("DuckDB"),
  "Doris should be listed before DuckDB"
);
assert.match(connect, /\[[^\]]*'Doris'[^\]]*'ClickHouse'[^\]]*'S3'[^\]]*\]\.includes\(connectionOption\.dbType\)/);
assert.match(connect, /\[[^\]]*'MySQL'[^\]]*'Doris'[^\]]*'ClickHouse'[^\]]*'ElasticSearch'[^\]]*\]\.includes\(connectionOption\.dbType\)/);
assert.match(readConnectSource.defaults(), /Doris:[\s\S]*?user: "root"[\s\S]*?password: ""[\s\S]*?port: 9030[\s\S]*?database: ""[\s\S]*?useSSL: false/);

const logo = read("resources/icon/doris.svg");
assert.match(logo, /<svg/);
assert.match(logo, /Doris/);

console.log("dorisUiConfig tests passed");
