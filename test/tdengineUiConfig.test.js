const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

const vue = readConnectSource();
assert.match(vue, /TDengine/);
assert.match(vue, /resources\/icon\/tdengine\.svg/);
assert.match(readConnectSource.defaults(), /TDengine:[\s\S]*?user: "root"/);
assert.match(readConnectSource.defaults(), /TDengine:[\s\S]*?password: "taosdata"/);
assert.match(readConnectSource.defaults(), /TDengine:[\s\S]*?port: 6041/);
assert.match(readConnectSource.defaults(), /TDengine:[\s\S]*?database: ""/);
assert.match(readConnectSource.defaults(), /TDengine:[\s\S]*?useSSL: false/);
assert.match(readConnectSource.defaults(), /TDengine:[\s\S]*?connectTimeout: 5000/);
assert.match(readConnectSource.defaults(), /TDengine:[\s\S]*?requestTimeout: 10000/);
assert.match(vue, /'TDengine'[\s\S]*\.includes\(connectionOption\.dbType\)/);

const iconPath = path.resolve(__dirname, "..", "resources/icon/tdengine.svg");
assert.ok(fs.existsSync(iconPath));
assert.match(fs.readFileSync(iconPath, "utf8"), /<svg/);

const schemaNode = read("src/model/database/schemaNode.ts");
assert.match(schemaNode, /DatabaseType\.TDENGINE/);

const tableGroup = read("src/model/main/tableGroup.ts");
assert.match(tableGroup, /DatabaseType\.TDENGINE/);

console.log("tdengineUiConfig tests passed");
