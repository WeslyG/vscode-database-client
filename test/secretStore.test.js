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
      esToken: "es-secret",
      connectionUrl: "mysql://root:s3cret@localhost:3306/db",
    },
    overrides
  );
}

async function run() {
  const secrets = new FakeSecrets();
  SecretStore.init(secrets);

  // --- one keychain entry per connection, scoped like the memento
  assert.strictEqual(SecretStore.id("abc"), "dbclient.secret.abc");

  // --- round trip
  const first = node();
  await SecretStore.save(first);
  assert.ok(secrets.map.has("dbclient.secret.1700000000000"));

  const stored = JSON.parse(secrets.map.get("dbclient.secret.1700000000000"));
  assert.strictEqual(stored.password, "s3cret");
  assert.strictEqual(stored.sshPassword, "sshpass");
  assert.strictEqual(stored.sshPassphrase, "pp");
  assert.strictEqual(stored.secretAccessKey, "s3-secret");
  assert.strictEqual(stored.sessionToken, "s3-token");
  assert.strictEqual(stored.connectionUrl, "mysql://root:s3cret@localhost:3306/db");

  const restored = node({ password: undefined, esToken: undefined, secretAccessKey: undefined, sessionToken: undefined, connectionUrl: undefined, ssh: { host: "bastion", username: "root" } });
  SecretStore.apply(restored, await SecretStore.load("1700000000000"));
  assert.strictEqual(restored.password, "s3cret");
  assert.strictEqual(restored.ssh.password, "sshpass");
  assert.strictEqual(restored.ssh.passphrase, "pp");
  assert.strictEqual(restored.secretAccessKey, "s3-secret");
  assert.strictEqual(restored.sessionToken, "s3-token");


  assert.equal(restored.esToken, "es-secret");
  const tunnel = { dbType: "MySQL", ssh: { host: "bastion" } };
  SecretStore.apply(tunnel, { password: "db-only" });
  assert.equal(tunnel.password, "db-only");
  assert.equal(tunnel.ssh.password, undefined);
  await assert.rejects(SecretStore.save({ key: "1700000000000" }));
  assert.ok(secrets.map.has("dbclient.secret.1700000000000"), "empty replacement cannot clear");

  // --- strip leaves nothing behind in the serialized copy
  const serialized = node();
  SecretStore.strip(serialized);
  assert.strictEqual(serialized.password, undefined);
  assert.strictEqual(serialized.esToken, undefined);
  assert.strictEqual(serialized.secretAccessKey, undefined);
  assert.strictEqual(serialized.sessionToken, undefined);
  assert.strictEqual(serialized.connectionUrl, undefined);
  assert.strictEqual(serialized.ssh.password, undefined);
  assert.strictEqual(serialized.ssh.passphrase, undefined);
  assert.strictEqual(serialized.host, "localhost", "non-secret fields must survive");

  // --- deleting the connection drops the entry
  await SecretStore.forget("1700000000000");
  assert.ok(!secrets.map.has("dbclient.secret.1700000000000"));

  const hidden = { key: "hidden", dbType: "MySQL", usingSSH: false };
  await SecretStore.save({ ...hidden, password: "db", ssh: { password: "jump", passphrase: "phrase" } });
  await assert.rejects(SecretStore.save({ ...hidden, usingSSH: true, password: "db-new" }));
  await SecretStore.save({ ...hidden, password: "", ssh: { password: "" } }, "clear");
  assert.deepStrictEqual(await SecretStore.load(hidden.key), { sshPassphrase: "phrase" });
  await SecretStore.save({ ...hidden, ssh: { passphrase: "" } }, "clear");
  assert.equal(await SecretStore.load(hidden.key), undefined);

  // A standalone SSH password may arrive at the top level. The form edits
  // the nested alias, so erasing that field must not revive the original.
  const standalone = { key: "plain", dbType: "SSH" };
  await SecretStore.save({ ...standalone, password: "old" });
  await SecretStore.save({ ...standalone, ssh: { password: "new" } });
  assert.deepStrictEqual(await SecretStore.load(standalone.key), { sshPassword: "new" });
  await SecretStore.save({ ...standalone, ssh: { password: "" } }, "clear");
  assert.equal(await SecretStore.load(standalone.key), undefined);

  // --- a locked keychain must not destroy the only copy of a password
  const locked = new FakeSecrets();
  locked.failOnStore = true;
  SecretStore.init(locked);
  const keep = node({ key: "c", password: "must-survive" });
  await assert.rejects(SecretStore.save(keep));
  assert.strictEqual(keep.password, "must-survive", "the caller keeps the plaintext");
  SecretStore.init(secrets);

  SecretStore.init(undefined);
  assert.strictEqual(SecretStore.isEnabled(), false);
  await assert.rejects(SecretStore.save(node()));
  await assert.rejects(SecretStore.load("x"));
  await assert.rejects(SecretStore.forget("x"));

  console.log("secretStore: all assertions passed");
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
