const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

const connect = readConnectSource();

assert.match(connect, /ZooKeeper:\s*\{[\s\S]*icon: require\("@\/\.\.\/resources\/icon\/zookeeper\.svg"\)/);
assert.match(readConnectSource.groups(), /'ZooKeeper'/);
// the SSH switch is a schema rule now\nassert.match(connect, /SQLite: \{ showSsh: false \}/);\nassert.match(connect, /SSH: \{ showSsh: false \}/);
assert.match(readConnectSource.defaults(), /ZooKeeper:[\s\S]*?user: ""[\s\S]*?password: ""[\s\S]*?port: 2181[\s\S]*?database: "[\s\S]*?useSSL: false[\s\S]*?connectTimeout: 5000[\s\S]*?requestTimeout: 10000/);

const icon = fs.readFileSync(path.resolve(__dirname, "../resources/icon/zookeeper.svg"), "utf8");
assert.match(icon, /<svg/);

console.log("zookeeperUiConfig tests passed");
