const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");
const readConnectSource = require("./connectSource");

const source = readConnectSource();

assert.match(source, /Dameng:\s*\{[\s\S]*icon: require\("@\/\.\.\/resources\/icon\/dameng\.svg"\)[\s\S]*text:\s*"DM"/);
assert.match(readConnectSource.groups(), /'KingbaseES'[\s\S]*?'Dameng'/);
assert.match(readConnectSource.defaults(), /Dameng:[\s\S]*?user: "SYSDBA"[\s\S]*?encrypt: false[\s\S]*?port: 5236[\s\S]*?database: "SYSDBA"/);

console.log("damengUiConfig tests passed");
