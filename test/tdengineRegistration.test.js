const assert = require("assert");
const fs = require("fs");
const path = require("path");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

const constants = read("src/common/constants.ts");
assert.match(constants, /TDENGINE\s*=\s*"TDengine"/);

const pkg = JSON.parse(read("package.json"));
assert.strictEqual(pkg.dependencies["@tdengine/websocket"], "^3.5.0");

const webpackConfig = read("webpack.config.js");
assert.match(webpackConfig, /'@tdengine\/websocket':\s*'commonjs @tdengine\/websocket'/);

const runtime = require("../scripts/package").runtimePackages();
for (const name of [
  "@tdengine/websocket",  "async-mutex",  "json-bigint",  "moment-timezone",
  "uuid",  "websocket",  "bufferutil",  "es5-ext",
  "es6-iterator",  "esniff",  "event-emitter",  "d",
  "typedarray-to-buffer",  "utf-8-validate",  "yaeti",  "node-gyp-build",
  "winston",  "winston-daily-rotate-file",
]) {
  assert.ok(runtime.has(name), name + " in VSIX runtime");
}

const registry = read("src/service/databaseTypes.ts");
assert.match(registry, /TDengineConnection/);
assert.match(registry, /[DatabaseType\.TDENGINE]:[\s\S]*new TDengineConnection/);

const treeProvider = read("src/provider/treeDataProvider.ts");
const getKeyBlock = treeProvider.match(/private getKeyByNode[\s\S]*?return CacheKey\.DATBASE_CONECTIONS;/)[0];
assert.doesNotMatch(getKeyBlock, /DatabaseType\.TDENGINE/);

assert.match(registry, /icon\/tdengine\.svg/);
const connectionNode = read("src/model/database/connectionNode.ts");
assert.match(connectionNode, /this\.dbType != DatabaseType\.TDENGINE[\s\S]*this\.contextValue == ModelType\.CONNECTION/);
assert.match(connectionNode, /DatabaseType\.CASSANDRA\)[\s\S]*\? databaseNode\.schema[\s\S]*: databaseNode\.database/);

console.log("tdengineRegistration tests passed");
