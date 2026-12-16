const assert = require("assert");
const { requireTs } = require("./testSetup");

const { SecretStore } = requireTs("src/service/secretStore.ts");
const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
const { Node, CommandKey } = requireTs("src/model/interface/node.ts");
const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
const { Global } = requireTs("src/common/global.ts");

const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");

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
  const memento = new FakeMemento();
  // connections live in the global memento, and the cache reads its collapsed state
  // out of the same context
  Global.context = {
    globalState: memento,
    workspaceState: new FakeMemento(),
  };
  DatabaseCache.initCache();
  const secrets = new FakeSecrets();
  SecretStore.init(secrets);

  const mixed = Object.assign(new Node("mixed"), {
    key: "mixed", dbType: "ElasticSearch", esAuth: "token", esToken: "sentinel-token",
    password: "sentinel-db", usingSSH: true,
    ssh: { host: "jump", password: "ssh-only", passphrase: "sentinel-pp", algorithms: { cipher: ["aes"] } },
    secretAccessKey: "sentinel-secret", sessionToken: "sentinel-s3",
    connectionUrl: "sentinel-url", context: memento, uid: "sentinel-id", sshConfig: { password: "sentinel-alias" }
  });
  const snapshot = JSON.stringify(mixed);
  for (let attempt = 0; attempt < 2; attempt++) {
    const record = await Node.serializeConnection(mixed, "replace");
    assert.equal(record.esToken, undefined);
    assert.doesNotMatch(JSON.stringify(record), /sentinel|ssh-only/);
    assert.equal(JSON.stringify(mixed), snapshot);
    assert.notStrictEqual(record.ssh.algorithms.cipher, mixed.ssh.algorithms.cipher);
    const restored = structuredClone(record);
    SecretStore.apply(restored, await SecretStore.load(mixed.key));
    assert.equal(restored.ssh.password, "ssh-only");
    assert.deepStrictEqual(SecretStore.extract(restored), SecretStore.extract(mixed));
  }

  const node = new ConnectionNode("1700000000000", {
    host: "localhost",
    port: 3306,
    user: "root",
    password: "top-secret",
    dbType: "MySQL",
  });
  node.key = "1700000000000";
  node.context = memento;
  node.connectionKey = "dbclient.connections";

  await node.indent({ command: CommandKey.add, refresh: false });

  const stored = memento.data["dbclient.connections"];
  assert.ok(stored && stored["1700000000000"], "the connection must be persisted");
  assert.strictEqual(stored["1700000000000"].password, undefined, "the memento must not hold the password");
  assert.strictEqual(stored["1700000000000"].host, "localhost", "the rest of the connection must be persisted");
  assert.strictEqual(
    JSON.parse(secrets.map.get("dbclient.secret.1700000000000")).password,
    "top-secret",
    "the password must be in the keychain"
  );

  // --- editing the connection updates the same keychain entry
  node.password = "rotated";
  await node.indent({ command: CommandKey.update, intent: "replace", refresh: false });
  assert.strictEqual(
    JSON.parse(secrets.map.get("dbclient.secret.1700000000000")).password,
    "rotated"
  );
  assert.strictEqual(memento.data["dbclient.connections"]["1700000000000"].password, undefined);

  // --- removing the password removes the entry instead of leaving a stale secret
  node.password = undefined;
  await node.indent({ command: CommandKey.update, intent: "clear", refresh: false });
  assert.ok(!secrets.map.has("dbclient.secret.1700000000000"));

  // --- deleting the connection drops both the record and the entry
  node.password = "again";
  await node.indent({ command: CommandKey.update, intent: "replace", refresh: false });
  await node.indent({ command: CommandKey.delete, refresh: false });
  assert.strictEqual(memento.data["dbclient.connections"]["1700000000000"], undefined);
  assert.ok(!secrets.map.has("dbclient.secret.1700000000000"));

  const provider = new DbTreeDataProvider(Global.context, "dbclient.connections");
  const profile = new ConnectionNode("locked", {
    host: "db", user: "admin", dbType: "MySQL", password: "sentinel-db",
    usingSSH: true, ssh: { password: "ssh-only", host: "jump", passphrase: "sentinel-pass" }
  });
  await provider.addConnection(profile);
  const before = secrets.map.get(SecretStore.id("locked"));
  const calls = [];
  SecretStore.init({
    async get() { calls.push("get"); throw new Error("sentinel-read"); },
    async store() { calls.push("store"); },
    async delete() { calls.push("delete"); },
  });
  const [locked] = await provider.getConnectionNodes();
  assert.equal(locked.password, undefined);
  assert.equal(locked.ssh.password, undefined);
  calls.length = 0;
  locked.name = "renamed";
  await locked.indent({ command: CommandKey.update, intent: "preserve" });
  await DbTreeDataProvider.markUsed(locked);
  const { TableGroup } = requireTs("src/model/main/tableGroup.ts");
  const group = Object.assign(Object.create(TableGroup.prototype), {
    key: locked.key, dbType: "MySQL", connectionKey: locked.connectionKey, pinedTables: [],
    parent: { parent: locked, label: "sales" }, reload: async () => {}
  });
  await group.pinTable("items");
  const saved = memento.data["dbclient.connections"].locked;
  assert.equal(saved.name, "renamed");
  assert.ok(saved.lastUsedAt);
  assert.deepStrictEqual(saved.pinedTablesMap["default-sales"], ["items"]);
  assert.deepStrictEqual(calls, []);
  await assert.rejects(Node.serializeConnection(profile, "replace"), /keychain/);
  await assert.rejects(Node.serializeConnection(profile, "clear"), /keychain/);
  assert.deepStrictEqual(calls, ["get", "get"]);
  assert.equal(secrets.map.get(SecretStore.id("locked")), before);

  SecretStore.init(secrets);
  const [restored] = await provider.getConnectionNodes();
  assert.equal(restored.password, "sentinel-db");
  assert.equal(restored.ssh.password, "ssh-only");
  assert.equal(restored.ssh.passphrase, "sentinel-pass");
  assert.doesNotMatch(JSON.stringify(memento.data), /sentinel|ssh-only/);
  assert.equal(await Node.changed(saved, restored, "preserve"), false);
  assert.equal(await Node.changed(saved, restored, "replace"), false);
  restored.ssh.password = "changed";
  assert.equal(await Node.changed(saved, restored, "replace"), true);
  assert.equal(await Node.changed(saved, restored, "clear"), true);

  const rejecting = new FakeSecrets();
  rejecting.store = rejecting.delete = async () => { throw Error("sentinel-storage"); };
  SecretStore.init(rejecting);
  const rejected = Object.assign(new ConnectionNode("new", { dbType: "MySQL", password: "sentinel-new" }), {
    connectionKey: "dbclient.connections"
  });
  await assert.rejects(rejected.indent({ command: CommandKey.add }), /keychain/);
  await assert.rejects(restored.indent({ command: CommandKey.delete }), /keychain/);
  assert.deepStrictEqual(Object.keys(memento.data["dbclient.connections"]), ["locked"]);
  assert.equal(memento.data["dbclient.connections"].locked.name, "renamed");
  assert.doesNotMatch(JSON.stringify(memento.data), /sentinel|ssh-only/);

  SecretStore.init(secrets);
  await memento.update("dbclient.connections", {
    owner: { dbType: "SSH", key: "wrong", ssh: { host: "jump", username: "user", key: "wrong" } },
    plain: { dbType: "SSH", host: "plain", user: "admin", port: 22 }
  });
  await secrets.store(SecretStore.id("owner"), JSON.stringify({ sshPassword: "ssh-only" }));
  await secrets.store(SecretStore.id("plain"), JSON.stringify({ password: "sentinel-top" }));
  const [owner, plain] = await provider.getConnectionNodes();
  assert.equal(owner.sshConfig.key, "owner");
  assert.equal(owner.sshConfig.password, "ssh-only");
  assert.equal(plain.sshConfig.key, "plain");
  assert.equal(plain.sshConfig.password, "sentinel-top");
  assert.doesNotMatch(JSON.stringify(memento.data), /sentinel|ssh-only/);

  console.log("secretPersistence: all assertions passed");
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
