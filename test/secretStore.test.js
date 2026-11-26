const assert = require("assert");
const { requireTs } = require("./testSetup");

const { SecretStore } = requireTs("src/service/secretStore.ts");

/** Minimal stand-in for vscode.SecretStorage backed by a Map. */
class FakeSecrets {
  constructor() {
    this.map = new Map();
    this.failOnStore = false;
  }
  async get(key) {
    return this.map.get(key);
  }
  async store(key, value) {
    if (this.failOnStore) throw new Error("keychain is locked");
    this.map.set(key, value);
  }
  async delete(key) {
    this.map.delete(key);
  }
  async keys() {
    return Array.from(this.map.keys());
  }
}

function node(overrides = {}) {
  return Object.assign(
    {
      key: "1700000000000",
      global: true,
      host: "localhost",
      port: 3306,
      user: "root",
      password: "s3cret",
      ssh: { host: "bastion", username: "root", password: "sshpass", passphrase: "pp" },
      secretAccessKey: "s3-secret",
      sessionToken: "s3-token",
      connectionUrl: "mysql://root:s3cret@localhost:3306/db",
    },
    overrides
  );
}

async function run() {
  const secrets = new FakeSecrets();
  SecretStore.init(secrets);

  // --- one keychain entry per connection, scoped like the memento
  assert.strictEqual(SecretStore.id("abc", true), "dbclient.secret.g.abc");
  assert.strictEqual(SecretStore.id("abc", false), "dbclient.secret.w.abc");

  // --- round trip
  const first = node();
  assert.strictEqual(await SecretStore.save(first), true);
  assert.ok(secrets.map.has("dbclient.secret.g.1700000000000"));

  const stored = JSON.parse(secrets.map.get("dbclient.secret.g.1700000000000"));
  assert.strictEqual(stored.password, "s3cret");
  assert.strictEqual(stored.sshPassword, "sshpass");
  assert.strictEqual(stored.sshPassphrase, "pp");
  assert.strictEqual(stored.secretAccessKey, "s3-secret");
  assert.strictEqual(stored.sessionToken, "s3-token");
  assert.strictEqual(stored.connectionUrl, "mysql://root:s3cret@localhost:3306/db");

  const restored = node({ password: undefined, secretAccessKey: undefined, sessionToken: undefined, connectionUrl: undefined, ssh: { host: "bastion", username: "root" } });
  SecretStore.apply(restored, await SecretStore.load("1700000000000", true));
  assert.strictEqual(restored.password, "s3cret");
  assert.strictEqual(restored.ssh.password, "sshpass");
  assert.strictEqual(restored.ssh.passphrase, "pp");
  assert.strictEqual(restored.secretAccessKey, "s3-secret");
  assert.strictEqual(restored.sessionToken, "s3-token");

  // --- a workspace connection must not read the global entry
  assert.strictEqual(await SecretStore.load("1700000000000", false), undefined);

  // --- strip leaves nothing behind in the serialized copy
  const serialized = node();
  SecretStore.strip(serialized);
  assert.strictEqual(serialized.password, undefined);
  assert.strictEqual(serialized.secretAccessKey, undefined);
  assert.strictEqual(serialized.sessionToken, undefined);
  assert.strictEqual(serialized.connectionUrl, undefined);
  assert.strictEqual(serialized.ssh.password, undefined);
  assert.strictEqual(serialized.ssh.passphrase, undefined);
  assert.strictEqual(serialized.host, "localhost", "non-secret fields must survive");

  // --- deleting the connection drops the entry
  await SecretStore.forget("1700000000000", true);
  assert.ok(!secrets.map.has("dbclient.secret.g.1700000000000"));

  // --- migration: plaintext map is rewritten and the values move to the keychain
  const plain = {
    a: node({ key: "a", password: "p-a" }),
    b: node({ key: "b", password: undefined, ssh: undefined, secretAccessKey: undefined, sessionToken: undefined, connectionUrl: undefined }),
  };
  assert.strictEqual(await SecretStore.migrate(plain, true), true);
  assert.strictEqual(plain.a.password, undefined, "the map must not keep the password");
  assert.strictEqual(plain.a.host, "localhost");
  assert.strictEqual(JSON.parse(secrets.map.get("dbclient.secret.g.a")).password, "p-a");
  assert.ok(!secrets.map.has("dbclient.secret.g.b"), "a connection without secrets gets no entry");

  // --- an empty password is not a secret, but the field still gets cleaned up
  const empties = { d: { key: "d", password: "", ssh: { password: "" } } };
  assert.strictEqual(await SecretStore.migrate(empties, true), true);
  assert.strictEqual(empties.d.password, undefined);
  assert.strictEqual(empties.d.ssh.password, undefined);
  assert.ok(!secrets.map.has("dbclient.secret.g.d"));

  // --- a locked keychain must not destroy the only copy of a password
  const locked = new FakeSecrets();
  locked.failOnStore = true;
  SecretStore.init(locked);
  const keep = { c: node({ key: "c", password: "must-survive" }) };
  assert.strictEqual(await SecretStore.migrate(keep, true), false);
  assert.strictEqual(keep.c.password, "must-survive");

  // --- prune removes entries whose connection is gone, keeps the live one
  const pruning = new FakeSecrets();
  SecretStore.init(pruning);
  await pruning.store("dbclient.secret.g.live", "{}");
  await pruning.store("dbclient.secret.g.gone", "{}");
  await pruning.store("unrelated.key", "{}");
  await SecretStore.prune(["dbclient.secret.g.live"]);
  assert.ok(pruning.map.has("dbclient.secret.g.live"));
  assert.ok(!pruning.map.has("dbclient.secret.g.gone"));
  assert.ok(pruning.map.has("unrelated.key"), "other extensions' secrets must not be touched");

  // a connection moved from global to workspace leaves no entry behind
  await pruning.store("dbclient.secret.w.live", "{}");
  await SecretStore.prune(["dbclient.secret.g.live"]);
  assert.ok(pruning.map.has("dbclient.secret.g.live"));
  assert.ok(!pruning.map.has("dbclient.secret.w.live"));

  // --- without a keychain the store is inert instead of throwing
  SecretStore.init(undefined);
  assert.strictEqual(SecretStore.isEnabled(), false);
  assert.strictEqual(await SecretStore.save(node()), false);
  assert.strictEqual(await SecretStore.load("x", true), undefined);
  await SecretStore.forget("x", true);
  await SecretStore.prune([]);

  console.log("secretStore: all assertions passed");
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
