// Guards against reintroducing credential leaks.
//
// Each of these shipped at some point and each puts a secret somewhere a third
// party can read it: the notification centre, the output channel users paste into
// bug reports, and the webview devtools console.
process.chdir(__dirname + "/..");

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

function code(rel) {
  return fs
    .readFileSync(path.resolve(__dirname, "..", rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[ \t]*\/\/.*$/gm, "");
}

// 1. Connection passwords must never reach the notification centre: reportError
//    shows error.message, so a failure path that embeds the password would leak it.
{
  const source = code("src/common/Console.ts");
  assert.ok(
    !/show(Information|Error|Warning)Message\(\s*[^)]*password/i.test(source),
    "the console wrapper must not put a password into a notification"
  );
}

// 2. Console.log pops the output channel open, and the node carries password,
//    ssh credentials and cloud access keys.
{
  const source = code("src/service/connectionManager.ts");
  assert.ok(
    !/Console\.log\([^)]*JSON\.stringify\(opt\)/.test(source),
    "the full connection node must not be stringified into the output channel"
  );
}

// 3. The webview receives the node with plaintext credentials; logging it puts
//    them in the devtools console.
{
  const source = readConnectSource();
  const onEdit = source.slice(source.indexOf('.on("edit"'));
  const body = onEdit.slice(0, onEdit.indexOf('.on("connect"'));
  assert.ok(
    !/console\.log\(\s*node\s*\)/.test(body),
    "the connection node must not be logged in the webview console"
  );
}

// 4. syncState carries the auth token in state.userState.
for (const rel of ["src/vue/App.vue", "src/vue/result/App.vue"]) {
  const source = code(rel);
  assert.ok(
    !/console\.log\([^)]*['"]syncState['"][^)]*,\s*state/.test(source),
    `${rel}: syncState must not be logged -- it contains the auth token`
  );
}

async function roundTrip() {
  const { requireTs } = require("./testSetup");
  const { DbTreeDataProvider } = requireTs("src/provider/treeDataProvider.ts");
  const { Console } = requireTs("src/common/Console.ts");
  const { Global } = requireTs("src/common/global.ts");
  const { DatabaseCache } = requireTs("src/service/common/databaseCache.ts");
  const { databaseDescriptors } = requireTs("src/service/databaseTypes.ts");
  const { Node, CommandKey } = requireTs("src/model/interface/node.ts");
  const { FileManager } = requireTs("src/common/filesManager.ts");
  const { ConnectService } = requireTs("src/service/connect/connectService.ts");
  const { SecretStore } = requireTs("src/service/secretStore.ts");
  const { ViewManager } = requireTs("src/common/viewManager.ts");
  const log = [];
  for (const method of ["info", "debug", "error", "reportError"]) {
    Console[method] = (...args) => log.push(args.map(String).join(" "));
  }
  const key = "dbclient.connections";
  let records = {};
  const state = {
    get: (name, fallback) => name === key ? records : fallback,
    async update(name, value) { if (name === key) records = value; }
  };
  Global.context = { globalState: state, workspaceState: state, extensionPath: __dirname };
  DatabaseCache.initCache();
  const provider = new DbTreeDataProvider(Global.context, key);
  const vault = new Map();
  const secrets = {
    async store(id, value) { vault.set(id, value); },
    async get(id) { return vault.get(id); },
    async delete(id) { vault.delete(id); }
  };
  SecretStore.init(secrets);
  const fields = {
    MySQL: { timezone: "+00:00" }, SqlServer: { domain: "work", encrypt: false },
    ElasticSearch: { esAuth: "token" }, PostgreSQL: { schema: "public" },
    SQLite: { dbPath: ":memory:" }, DuckDB: { dbPath: ":memory:" },
    MongoDB: { useConnectionString: true, srv: true, replicaSet: "rs0" },
    Cassandra: { localDataCenter: "west" }, Redis: { redisMode: "sentinel", sentinels: "db:26379" },
    Kafka: { clientId: "client", brokers: "db:9092", kafkaAuth: "plain" },
    RabbitMQ: { vhost: "vhost", managementPort: 15672, managementUrl: "https://db" },
    S3: { endpoint: "https://db", forcePathStyle: false, accessKeyId: "id", bucket: "bucket" },
    SMB: { domain: "work", showHidden: true }, FTP: { encoding: "utf8" },
    SSH: { showHidden: true }, ZooKeeper: { zookeeperAuthScheme: "digest" },
    ClickHouse: { scheme: "https" },
  };
  for (const dbType of Object.keys(databaseDescriptors)) {
    const raw = {
      dbType, key: dbType, disable: true, host: "localhost", port: 42, user: "root", sslVerify: false,
      name: dbType, ...fields[dbType], tags: ["test"], password: "sentinel-password",
      connectionUrl: "mongodb://root:sentinel-url@db", esToken: "sentinel-es",
      secretAccessKey: "sentinel-key", sessionToken: "sentinel-token",
      ssh: { host: "jump", password: "sentinel-ssh", privateKey: "sentinel-private",
        passphrase: "sentinel-passphrase", algorithms: { cipher: ["aes"], extra: "sentinel-hidden" } },
      extra: "sentinel-extra", uid: "sentinel-runtime", sshConfig: { password: "sentinel-alias" },
      pinedTablesMap: { test: ["customers"] }
    };
    records[dbType] = await Node.serializeConnection(raw, "replace");
    assert.equal(records[dbType].sslVerify, false);
    assert.equal(records[dbType].key, undefined);
    assert.notStrictEqual(records[dbType].tags, raw.tags);
    assert.notStrictEqual(records[dbType].pinedTablesMap.test, raw.pinedTablesMap.test);
    for (const [field, value] of Object.entries(fields[dbType] || {})) {
      assert.strictEqual(records[dbType][field], value, dbType + " " + field);
    }
  }
  const nodes = await provider.getConnectionNodes();
  assert.equal(nodes.length, Object.keys(databaseDescriptors).length);
  for (const node of nodes) {
    assert.equal(node.ssh.password, "sentinel-ssh");
    assert.equal(node.password, "sentinel-password");
    assert.equal(node.connectionUrl, "mongodb://root:sentinel-url@db");
    assert.equal(node.esToken, "sentinel-es");
    const record = await Node.serializeConnection(node, "preserve");
    for (const [field, value] of Object.entries(fields[node.dbType] || {})) {
      assert.strictEqual(record[field], value, node.dbType + " " + field);
    }
  }
  assert.doesNotMatch(JSON.stringify(records), /sentinel-/);

  const { EsConnectionNode } = requireTs("src/model/es/model/esConnectionNode.ts");
  const probeTokens = [];
  EsConnectionNode.prototype.execute = async function () {
    probeTokens.push(this.esToken);
    return { version: { number: "8.0.0" } };
  };
  records = { ElasticSearch: { ...records.ElasticSearch, disable: false } };
  await provider.getConnectionNodes();
  assert.deepEqual(probeTokens, ["sentinel-es"], "startup version probe uses restored auth");

  records = {
    one: { name: "first", disable: true, dbType: "ElasticSearch", host: "localhost", esToken: "sentinel-one" },
    two: { name: "second", dbType: "MySQL", host: "db", password: "sentinel-two",
      ssh: { host: "jump", password: "sentinel-jump" }, connectionUrl: "sentinel-url" },
    unsafe: { dbType: "RabbitMQ", managementUrl: "https://user:sentinel-url@db" }
  };
  const service = new ConnectService();
  let exported;
  FileManager.record = async (_, data) => { exported = data; return "config.json"; };
  FileManager.show = () => {};
  await service.openConfig();
  assert.doesNotMatch(exported, /sentinel-/);
  assert.deepEqual(Object.keys(JSON.parse(exported)), ["one", "two", "unsafe"]);
  assert.throws(() => Node.requireProtected(records.unsafe), /endpoint/);
  await assert.rejects(Node.serializeConnection(records.unsafe, "preserve"), /endpoint/);

  await secrets.store(SecretStore.id("two"), JSON.stringify({ password: "sentinel-old" }));
  const [one, two] = await provider.getConnectionNodes();
  await assert.rejects(one.indent({ command: CommandKey.update, intent: "preserve" }), /Edit Connection/);
  assert.equal(records.one.esToken, "sentinel-one");
  await provider.addConnection(one, "replace");
  assert.equal(records.one.esToken, undefined);
  assert.equal((await SecretStore.load("one")).esToken, "sentinel-one");
  assert.equal(records.two.password, "sentinel-two");
  assert.equal(two.password, "sentinel-two");
  const panel = {
    on(name, fn) { this[name] = fn; return this; },
    emit(name, data) { this.last = name; this[name + "Data"] = structuredClone(data); }
  };
  ViewManager.createWebviewPanel = opt => opt.eventHandler(panel);
  service.connect = async () => {};
  await service.openConnect(provider, two);
  await panel["route-connect"]();
  const form = panel.editData;
  const submit = connectionOption => panel.connecting({ connectionOption: structuredClone(connectionOption) });
  await submit({ ...form, ssh: {} });
  assert.equal(panel.last, "error");
  assert.equal(records.two.ssh.password, "sentinel-jump");
  await submit(form);
  assert.equal(panel.last, "success");
  assert.doesNotMatch(JSON.stringify(records.two), /sentinel-/);
  const stored = await SecretStore.load("two");
  assert.equal(stored.password, "sentinel-two");
  assert.equal(stored.sshPassword, "sentinel-jump");
  assert.equal(stored.connectionUrl, "sentinel-url");
  await submit({ ...form, password: "", ssh: { host: "jump", password: "" }, connectionUrl: "" });
  assert.equal(panel.last, "success");
  assert.equal(await SecretStore.load("two"), undefined);

  SecretStore.init({
    async get() { throw Error("sentinel-get"); },
    async store() { assert.fail("must not replace after failed read"); },
    async delete() { assert.fail("must not clear after failed read"); }
  });
  const [locked] = await provider.getConnectionNodes();
  await service.openConnect(provider, locked);
  await panel["route-connect"]();
  SecretStore.init(secrets);
  await submit({ ...panel.editData, esToken: "sentinel-change" });
  assert.equal(panel.last, "error");
  assert.equal((await SecretStore.load("one")).esToken, "sentinel-one");
  // Disable tunneling and remove its optional config block in the public editor.
  // The next edit can see only the DB password, even if Vue adds a blank SSH form.
  const tunnel = { dbType: "MySQL", key: "hidden", host: "db", password: "sentinel-db",
    usingSSH: true, ssh: { host: "jump", password: "sentinel-ssh", passphrase: "sentinel-pp" } };
  const publicData = await Node.serializeConnection(tunnel, "replace");
  delete publicData.ssh;
  publicData.usingSSH = false;
  records = { hidden: await Node.serializeConnection(publicData, "preserve") };
  for (const password of ["sentinel-rotated", ""]) {
    const [current] = await provider.getConnectionNodes();
    await service.openConnect(provider, current);
    await panel["route-connect"]();
    await submit({ ...panel.editData, name: "metadata", password, ssh: { host: "", type: "password" } });
    assert.equal(panel.last, "success");
    const secret = await SecretStore.load("hidden");
    assert.equal(secret?.password, password || undefined);
    assert.equal(secret?.sshPassword, "sentinel-ssh");
    assert.equal(secret?.sshPassphrase, "sentinel-pp");
    assert.doesNotMatch(JSON.stringify(records), /sentinel-/);
    // Remove the blank defaults before opening the next edit.
    delete records.hidden.ssh;
  }
  const [hidden] = await provider.getConnectionNodes();
  await hidden.indent({ command: CommandKey.delete });
  assert.equal(await SecretStore.load("hidden"), undefined);

  assert.doesNotMatch(log.join("\n"), /sentinel-/);
}

roundTrip().then(() => console.log("credentialLeaks: all assertions passed")).catch(error => {
  console.error(error);
  process.exit(1);
});
