// A connector should read the settings it needs, not the fifty optional fields a
// connection node carries. Node still holds them flat -- a saved connection is a
// serialised Node -- but each constructor now names its own view of it, so a renamed
// field is a compile error instead of a silent undefined.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

const options = read("src/model/interface/nodeOptions.ts");
for (const name of ["TlsNodeOptions", "ConnectionTarget", "SqlNodeOptions", "KafkaNodeOptions",
    "S3NodeOptions", "RedisNodeOptions", "MongoNodeOptions", "RabbitMQNodeOptions",
    "ZooKeeperNodeOptions", "CassandraNodeOptions"]) {
    assert.match(options, new RegExp(`export interface ${name}\\b`), `${name} is declared`);
}

// --- the TLS fields are one group, and the builder takes that group rather than a node
assert.match(options, /export interface TlsNodeOptions \{[\s\S]*?useSSL[\s\S]*?sslVerify[\s\S]*?caPath[\s\S]*?clientCertPath[\s\S]*?clientKeyPath/);
const tls = read("src/service/connect/tls.ts");
assert.match(tls, /tlsPolicy\(node: TlsNodeOptions\)/);
assert.match(tls, /buildTlsOptions\(node: TlsNodeOptions/);

// --- every connector names its own options; ES is the exception and says why
const connectors = fs.readdirSync(path.join(root, "src/service/connect"))
    .filter((name) => name.endsWith("Connection.ts"))
    .map((name) => `src/service/connect/${name}`);

const stillTakesNode = [];
for (const file of connectors) {
    const source = read(file);
    const constructor = source.match(/constructor\(([\s\S]{0,400}?)\)\s*\{/);
    if (!constructor) {
        continue;
    }
    const params = constructor[1];
    if (/:\s*Node\b/.test(params)) {
        stillTakesNode.push(file);
    }
}
assert.deepStrictEqual(
    stillTakesNode,
    ["src/service/connect/esConnection.ts"],
    "only the connector that builds tree nodes still takes a whole node",
);
assert.match(read("src/service/connect/esConnection.ts"), /EsIndexGroup/);

// --- and the helpers beside them were narrowed with them
const narrowed = {
    "src/service/connect/kafkaConnection.ts": "createKafkaConfig(node: KafkaNodeOptions)",
    "src/service/connect/s3Connection.ts": "createS3ClientConfig(node: S3NodeOptions)",
    "src/service/connect/redisConnection.ts": "buildTlsOptions(node, { minVersion: \"TLSv1\" })",
    "src/service/connect/mongoConnection.ts": "tlsPolicy(node)",
    "src/service/connect/rabbitmqConnection.ts": "createRabbitMQAmqpUrl(node: RabbitMQNodeOptions)",
    "src/service/connect/zookeeperConnection.ts": "createZooKeeperConfig(node: ZooKeeperNodeOptions)",
    "src/service/connect/cassandraConnection.ts": "createCassandraClientOptions(node: CassandraNodeOptions)",
};
for (const [file, needle] of Object.entries(narrowed)) {
    assert.ok(read(file).includes(needle), `${file} narrows its helper`);
}

// --- a Node satisfies every view of it, which is why no call site had to change
const node = read("src/model/interface/node.ts");
for (const field of ["useSSL", "sslVerify", "caPath", "clientCertPath", "clientKeyPath",
    "brokers", "clientId", "kafkaAuth", "region", "endpoint", "accessKeyId",
    "redisMode", "sentinels", "sentinelMaster", "replicaSet", "vhost", "zookeeperAuthScheme"]) {
    assert.match(node, new RegExp(`public ${field}\\??:`), `Node still stores ${field}`);
}

console.log(`connectorOptions: ${connectors.length} connectors, ${stillTakesNode.length} still take a node`);
