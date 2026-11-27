const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

const connect = readConnectSource();
assert.match(connect, /Neo4j:\s*\{[\s\S]*icon: require\("@\/\.\.\/resources\/icon\/neo4j\.svg"\)/);
assert.match(readConnectSource.groups(), /'Neo4j'/);
assert.match(connect, /\[[^\]]*'Neo4j'[^\]]*\]\.includes\(connectionOption\.dbType\)/);
assert.match(readConnectSource.defaults(), /Neo4j:[\s\S]*?user: "neo4j"[\s\S]*?port: 7687[\s\S]*?database: "neo4j"[\s\S]*?useSSL: false[\s\S]*?connectTimeout: 5000[\s\S]*?requestTimeout: 10000/);

const icon = fs.readFileSync(path.resolve(__dirname, "../resources/icon/neo4j.svg"), "utf8");
assert.match(icon, /<svg/);
console.log("neo4jUiConfig tests passed");
