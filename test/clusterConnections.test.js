// A single host field cannot express a cluster, a replica set or a set of sentinels, and a
// connector that silently talks to one node reports "MOVED" or an election as a user error.
// The address rules are pure functions, so they are checked here without a server.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { RedisConnection } = requireTs("src/service/connect/redisConnection.ts");
const { MongoConnection } = requireTs("src/service/connect/mongoConnection.ts");

// redis: a comma separated list, with or without per-node ports
assert.deepStrictEqual(RedisConnection.parseNodes("10.0.0.1:6379,10.0.0.2:6380", 6379), [
    { host: "10.0.0.1", port: 6379 },
    { host: "10.0.0.2", port: 6380 },
]);
assert.deepStrictEqual(RedisConnection.parseNodes("10.0.0.1,10.0.0.2", 7000), [
    { host: "10.0.0.1", port: 7000 },
    { host: "10.0.0.2", port: 7000 },
]);
// an empty field still points at the default node instead of throwing
assert.deepStrictEqual(RedisConnection.parseNodes("", 6379), [{ host: "127.0.0.1", port: 6379 }]);
// spaces and semicolons separate as well as commas
assert.deepStrictEqual(RedisConnection.parseNodes(" a:1 ; b:2 ", 6379), [
    { host: "a", port: 1 },
    { host: "b", port: 2 },
]);

// mongodb: members and the set name, a connection string still wins
const mongo = Object.create(MongoConnection.prototype);
const build = (node) => MongoConnection.prototype.buildUrl.call({ node }, node);

assert.strictEqual(build({ host: "h1", port: 27017 }), "mongodb://h1:27017");
assert.strictEqual(
    build({ host: "h1,h2,h3", port: 27017, replicaSet: "rs0" }),
    "mongodb://h1:27017,h2:27017,h3:27017/?replicaSet=rs0"
);
assert.strictEqual(
    build({ host: "h1:27018,h2:27019", port: 27017, replicaSet: "rs0", user: "u", password: "p" }),
    "mongodb://u:p@h1:27018,h2:27019/?replicaSet=rs0"
);
assert.strictEqual(
    build({ host: "ignored", port: 1, connectionUrl: "mongodb+srv://x/y" }),
    "mongodb+srv://x/y",
    "an explicit connection string is used as it is"
);
// credentials that would break a URL are escaped
assert.strictEqual(
    build({ host: "h1", port: 27017, user: "a@b", password: "p:w" }),
    "mongodb://a%40b:p%3Aw@h1:27017"
);
assert.ok(mongo);

console.log("clusterConnections: redis node lists and mongodb replica set addresses are built");
