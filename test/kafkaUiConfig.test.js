const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

const connect = readConnectSource();
const kafkaPath = path.resolve(__dirname, "../src/vue/connect/component/Kafka.vue");

assert.ok(fs.existsSync(kafkaPath), "Kafka.vue exists");
const kafka = fs.readFileSync(kafkaPath, "utf8");

assert.match(connect, /import Kafka from "\.\/component\/Kafka\.vue"/);
assert.match(connect, /components: \{[\s\S]*Kafka/);
assert.match(connect, /Kafka:\s*\{[\s\S]*icon: require\("@\/\.\.\/resources\/icon\/kafka\.svg"\)/);
assert.match(readConnectSource.groups(), /'Kafka'/);
assert.match(connect, /<Kafka\s+v-else-if="connectionOption\.dbType == 'Kafka'"/);
// the SSL switch comes from the form schema now, not from an array in the template\nassert.match(connect, /Kafka: \{[^}]*showSsl: true/);
assert.match(readConnectSource.defaults(), /Kafka:[\s\S]*?host: "127[\s\S]*?brokers: "127[\s\S]*?clientId: "dbclient"[\s\S]*?kafkaAuth: "none"[\s\S]*?port: null/);

assert.match(kafka, /Brokers/);
assert.match(kafka, /Client ID/);
assert.match(kafka, /kafkaAuth/);
assert.match(kafka, /scram-sha-256/);
assert.match(kafka, /scram-sha-512/);
assert.match(kafka, /connectionOption\.host = value/);
assert.match(kafka, /connectionOption\.brokers = value/);

console.log("kafkaUiConfig tests passed");
