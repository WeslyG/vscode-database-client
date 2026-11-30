const assert = require("assert");
const { requireTs } = require("./testSetup");

const {
  createKafkaConfig,
  normalizeKafkaBrokers,
} = requireTs("src/service/connect/kafkaConnection.ts");

assert.deepStrictEqual(
  normalizeKafkaBrokers({ brokers: "broker1:9092, broker2:9093" }),
  ["broker1:9092", "broker2:9093"]
);

assert.deepStrictEqual(
  normalizeKafkaBrokers({ host: "127.0.0.1", port: 9092 }),
  ["127.0.0.1:9092"]
);

assert.deepStrictEqual(
  normalizeKafkaBrokers({ host: "127.0.0.1:19092" }),
  ["127.0.0.1:19092"]
);

// a timeout from the form becomes a timer delay inside kafkajs, so it is never negative
const zeroTimeout = createKafkaConfig({ host: "kafka-z", port: 9092, connectTimeout: -1, requestTimeout: 0 });
assert.strictEqual(zeroTimeout.connectionTimeout, 5000, "a negative connect timeout falls back to the default");
assert.strictEqual(zeroTimeout.requestTimeout, 30000, "a zero request timeout falls back to the default");
const junkTimeout = createKafkaConfig({ host: "kafka-j", port: 9092, connectTimeout: "soon", requestTimeout: "12000" });
assert.strictEqual(junkTimeout.connectionTimeout, 5000, "a timeout that is not a number falls back");
assert.strictEqual(junkTimeout.requestTimeout, 12000, "a timeout from the form is used as it is");
const tightTimeout = createKafkaConfig({ host: "kafka-t", port: 9092, connectTimeout: 1500, requestTimeout: 2000 });
assert.strictEqual(tightTimeout.connectionTimeout, 1500, "a short but sane timeout is kept");

const plain = createKafkaConfig({
  brokers: "kafka-a:9092,kafka-b:9092",
  clientId: "dbclient-ui",
  kafkaAuth: "plain",
  user: "alice",
  password: "secret",
  useSSL: true,
});

assert.strictEqual(plain.clientId, "dbclient-ui");
assert.deepStrictEqual(plain.brokers, ["kafka-a:9092", "kafka-b:9092"]);
// the switch is on and verification was not asked for, so the certificate is accepted:
// this used to be hardcoded to false whatever the form said
assert.deepStrictEqual(plain.ssl, { rejectUnauthorized: false });
assert.strictEqual(plain.sasl.mechanism, "plain");
assert.strictEqual(plain.sasl.username, "alice");
assert.strictEqual(plain.sasl.password, "secret");

const scram = createKafkaConfig({
  host: "kafka-c",
  port: 9094,
  kafkaAuth: "scram-sha-512",
  user: "bob",
  password: "pw",
});

assert.deepStrictEqual(scram.brokers, ["kafka-c:9094"]);
assert.strictEqual(scram.clientId, "dbclient");
assert.strictEqual(scram.sasl.mechanism, "scram-sha-512");
assert.strictEqual(scram.ssl, undefined);

// verification is a choice, and it is the one the form asked for
const verified = createKafkaConfig({
  host: "kafka-d",
  port: 9095,
  useSSL: true,
  sslVerify: true,
});
assert.deepStrictEqual(verified.ssl, { rejectUnauthorized: true });

// a certificate the user picked is read and handed to the driver
const dir = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "airdb-kafka-"));
const caPath = require("path").join(dir, "ca.pem");
require("fs").writeFileSync(caPath, "CA");
const withCa = createKafkaConfig({ host: "kafka-e", port: 9096, useSSL: true, caPath });
assert.ok(Buffer.isBuffer(withCa.ssl.ca), "the CA file is read");
assert.strictEqual(withCa.ssl.rejectUnauthorized, false, "a self-signed cluster still connects");
require("fs").rmSync(dir, { recursive: true, force: true });

console.log("kafkaConnectionConfig tests passed");
