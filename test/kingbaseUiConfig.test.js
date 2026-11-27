const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

const source = readConnectSource();

assert.match(source, /KingbaseES:\s*\{[\s\S]*icon: require\("@\/\.\.\/resources\/icon\/kingbase\.svg"\)[\s\S]*text:\s*"KB"/);
assert.match(readConnectSource.groups(), /'PostgreSQL'[\s\S]*?'KingbaseES'/);
assert.match(source, /\[[^\]]*'KingbaseES'[^\]]*'S3'[^\]]*\]\.includes\(connectionOption\.dbType\)/);
assert.match(source, /\[[^\]]*'KingbaseES'[^\]]*'ElasticSearch'[^\]]*\]\.includes\(connectionOption\.dbType\)/);
assert.match(
  readConnectSource.defaults(),
  /KingbaseES:[\s\S]*?user: "system"[\s\S]*?encrypt: false[\s\S]*?port: 54321[\s\S]*?database: "test"/
);

console.log("kingbaseUiConfig tests passed");
