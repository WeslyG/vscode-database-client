const assert = require("assert");
const { requireTs } = require("./testSetup");

const { SecretStore } = requireTs("src/service/secretStore.ts");
const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
const { CommandKey } = requireTs("src/model/interface/node.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { Global } = requireTs("src/common/global.ts");

class FakeSecrets {
  constructor() {
    this.map = new Map();
  }
  async get(key) {
    return this.map.get(key);
  }
  async store(key, value) {
    this.map.set(key, value);
  }
  async delete(key) {
    this.map.delete(key);
  }
  async keys() {
    return Array.from(this.map.keys());
  }
}

class FakeMemento {
  constructor() {
    this.data = {};
  }
  get(key, defaultValue) {
    return this.data[key] === undefined ? defaultValue : this.data[key];
  }
  async update(key, value) {
    this.data[key] = value;
  }
}

async function run() {
  // the cache reads its collapsed/expanded state out of the extension context
  Global.context = {
    globalState: { get: (_k, d) => d, update: async () => {} },
    workspaceState: { get: (_k, d) => d, update: async () => {} },
  };
  DatabaseCache.initCache();
  const secrets = new FakeSecrets();
  SecretStore.init(secrets);

  const memento = new FakeMemento();
  const node = new ConnectionNode("1700000000000", {
    host: "localhost",
    port: 3306,
    user: "root",
    password: "top-secret",
    dbType: "MySQL",
  });
  node.key = "1700000000000";
  node.global = true;
  node.context = memento;
  node.connectionKey = "dbclient.connections";

  await node.indent({ command: CommandKey.add, refresh: false });

  const stored = memento.data["dbclient.connections"];
  assert.ok(stored && stored["1700000000000"], "the connection must be persisted");
  assert.strictEqual(stored["1700000000000"].password, undefined, "the memento must not hold the password");
  assert.strictEqual(stored["1700000000000"].host, "localhost", "the rest of the connection must be persisted");
  assert.strictEqual(
    JSON.parse(secrets.map.get("dbclient.secret.g.1700000000000")).password,
    "top-secret",
    "the password must be in the keychain"
  );

  // --- editing the connection updates the same keychain entry
  node.password = "rotated";
  await node.indent({ command: CommandKey.update, refresh: false });
  assert.strictEqual(
    JSON.parse(secrets.map.get("dbclient.secret.g.1700000000000")).password,
    "rotated"
  );
  assert.strictEqual(memento.data["dbclient.connections"]["1700000000000"].password, undefined);

  // --- removing the password removes the entry instead of leaving a stale secret
  node.password = undefined;
  await node.indent({ command: CommandKey.update, refresh: false });
  assert.ok(!secrets.map.has("dbclient.secret.g.1700000000000"));

  // --- deleting the connection drops both the record and the entry
  node.password = "again";
  await node.indent({ command: CommandKey.update, refresh: false });
  await node.indent({ command: CommandKey.delete, refresh: false });
  assert.strictEqual(memento.data["dbclient.connections"]["1700000000000"], undefined);
  assert.ok(!secrets.map.has("dbclient.secret.g.1700000000000"));

  console.log("secretPersistence: all assertions passed");
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
