const assert = require("node:assert/strict");
const { requireTs, vscodeStub } = require("./testSetup");
requireTs("src/service/secretStore.ts");
const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
const { SchemaNode } = requireTs("src/model/database/schemaNode.ts");
const { Global } = requireTs("src/common/global.ts");
const { ViewManager } = requireTs("src/common/viewManager.ts");
const { ConnectionManager: pool } = requireTs("src/service/connectionManager.ts");
const { AvailabilityRegistry } = requireTs("src/service/connect/availability.ts");
const { QueryUnit } = requireTs("src/service/queryUnit.ts");
const { QueryRunner } = requireTs("src/service/connect/queryRunner.ts");
const tick = () => new Promise(resolve => setImmediate(resolve));

const sockets = [];
const pendingSetup = Promise.withResolvers();
let wrongSchemaQueries = 0;
class FakeSocket {
    constructor(node) {
        this.expected = node.schema;
        sockets.push(this);
    }
    connect(done) { setImmediate(done); }
    isAlive() { return !this.closed; }
    end() { this.closed = true; }
    query(sql, done) {
        const setup = /^(?:use |set schema )['\x60](.+)['\x60];?$/.exec(sql);
        if (setup) {
            this.setups = (this.setups || 0) + 1;
            this.current = setup[1];
            if (this.current === "denied") return done(Error("no access"));
            if (this.current === "pending") {
                this.finish = done;
                pendingSetup.resolve(this);
                return;
            }
            return done(null, []);
        }
        if (this.current !== this.expected) wrongSchemaQueries++;
        if (sql === "hold" || sql === "select hold LIMIT 10,10") {
            this.finish = done;
            return;
        }
        done(null, [this.current]);
    }
}
const read = async node => (await node.execute("select schema"))[0];

async function main() {
    const memento = { get: (_, fallback) => fallback, async update() {} };
    Global.context = { globalState: memento, workspaceState: memento, extensionPath: __dirname };
    requireTs("src/service/common/databaseCache.ts").DatabaseCache.initCache();
    pool.create = async node => new FakeSocket(node);

    // Race the first open in both orders, then reuse each socket without a schema switch.
    for (const reverse of [false, true]) {
        const root = new ConnectionNode("pg", { dbType: "PostgreSQL", database: "postgres", host: "test", port: 5432 });
        const a = new SchemaNode("public", root);
        const b = new SchemaNode("pg_catalog", root);
        const pair = reverse ? [b, a] : [a, b];
        const before = sockets.length;
        for (let i = 0; i < 50; i++) {
            assert.deepEqual(await Promise.all(pair.map(read)), pair.map(node => node.schema));
            assert.deepEqual(await Promise.all([read(a), read(b)]), ["public", "pg_catalog"]);
        }
        assert.equal(wrongSchemaQueries, 0);
        assert.equal(sockets.length, before + 2);
        assert.ok(sockets.slice(before).every(socket => socket.setups === 1));
        pool.removeConnection(a.getConnectId());
    }

    // C09: the two real SchemaNode.execute calls used to share the first USE.
    const mysql = new ConnectionNode("mysql", { dbType: "MySQL", host: "test", port: 3306 });
    const a = new SchemaNode("first_db", mysql);
    const b = new SchemaNode("second_db", mysql);
    assert.deepEqual(await Promise.all([a.execute("select 1"), b.execute("select 2")]), [["first_db"], ["second_db"]]);
    const { sessionKey, tunnelKey } = requireTs("src/service/sessionKey.ts");
    assert.equal(a.getConnectId(), b.getConnectId());
    assert.notEqual(sessionKey(a), sessionKey(b));
    for (const change of [{ host: "other" }, { port: 33 }, { dbType: "PostgreSQL" }, { database: "other" },
        { key: "other" }, { dbPath: "other" }]) {
        assert.notEqual(sessionKey(a), sessionKey({ ...a, ...change }));
    }
    assert.notEqual(sessionKey({ ...a, database: "a@b", schema: "c" }), sessionKey({ ...a, database: "a", schema: "b@c" }));
    const url = "https://user:secret@example.org:7777/test?token=private";
    assert.doesNotMatch(sessionKey({ ...a, password: "secret", host: url, connectionUrl: url, endpoint: url }), /secret|private/);

    const list = "https://first, https://user:secret@second:9876/path?access=private#hidden,https://third";
    const endpoints = { ...a, host: list, connectionUrl: list, brokers: list, endpoint: list, usingSSH: true, ssh: { host: list } };
    for (const key of [sessionKey(endpoints), tunnelKey(endpoints)]) {
        assert.doesNotMatch(key, /user|secret|private|hidden/);
        assert.match(key, /second:9876/);
        assert.match(key, /third/);
    }

    const rabbit = { key: "rabbit", dbType: "RabbitMQ", connectionUrl: "amqp://broker/vhost" };
    for (const keyFor of [sessionKey, tunnelKey]) {
        for (const connectionUrl of [
            "amqp://alice:secret,more@broker/vhost",
            "amqp://broker/vhost?token=private,hidden#tail,fragment",
            "amqp://alice:secret,more@broker/vhost?token=private,hidden",
        ]) {
            assert.equal(keyFor({ ...rabbit, connectionUrl }), keyFor(rabbit), "credentials and query values must not affect identity");
        }
        assert.notEqual(keyFor({ ...rabbit, connectionUrl: "amqp://broker/vhost,other" }), keyFor(rabbit));
        const west = name => ({ ...rabbit, connectionUrl: "amqp://broker/team," + name + "@west" });
        assert.notEqual(keyFor(west("alice")), keyFor(west("bob")));
        assert.match(keyFor(west("alice")), /team,alice@west/);
        assert.equal(keyFor(west("bob")), keyFor({ ...rabbit, connectionUrl: "amqp://user:secret,more@broker/team,bob@west?token=a,b" }));

        // AMQP uses the entire pathname as one virtual host, even if it resembles a URL list.
        const amqp = connectionUrl => keyFor({ ...rabbit, connectionUrl });
        const alice = amqp("amqp://broker/team,https://alice@west");
        const bob = amqp("amqp://broker/team,https://bob@west");
        assert.notEqual(alice, bob);
        assert.equal(alice, amqp("amqp://user:secret,more@broker/team,https://alice@west?token=private,hidden#tail"));
        const clean = amqp("amqp://first/vhost,amqp://second");
        const embedded = amqp("amqp://first/vhost,amqp://user:secret@second");
        const spaced = amqp("amqp://first/vhost, amqp://user:secret,more@second?token=a,b#hidden");
        assert.notEqual(embedded, clean);
        assert.notEqual(spaced, clean);
        assert.notEqual(embedded, amqp("amqp://first/vhost,amqp://user:other@second"));
        assert.notEqual(amqp("amqp://first/other,amqp://second"), clean);
        for (const key of [alice, bob, embedded, spaced]) {
            assert.doesNotMatch(key, /alice|bob|user|secret|more|@|token|private|hidden|tail/);
        }
        assert.equal(amqp("amqp://broker/vhost?token=a,https://private/path"), keyFor(rabbit));
        assert.equal(amqp("amqp://broker/vhost#tail,https://private/path"), keyFor(rabbit));

        const etcd = { key: "list", dbType: "Etcd", connectionUrl: list };
        assert.equal(keyFor(etcd), keyFor({ ...etcd, connectionUrl: "https://first,https://second:9876/path,https://third" }));
        const protectedList = "https://first,https://alice:secret,more@second:9876/path?token=private,hidden,https://third";
        assert.equal(keyFor({ ...etcd, connectionUrl: protectedList }), keyFor(etcd));
        assert.notEqual(keyFor({ ...etcd, connectionUrl: protectedList.replace("third", "fourth") }), keyFor(etcd));
    }

    const test = new ConnectionNode("setup", { dbType: "MySQL", host: "test" });
    await assert.rejects(read(new SchemaNode("denied", test)), /no access/);
    assert.equal(pool.peek(test.getConnectId()), undefined);
    assert.equal(await read(new SchemaNode("allowed", test)), "allowed", "failed USE cannot block other databases");
    pool.close(test.getConnectId());

    const slow = new SchemaNode("pending", test);
    const first = slow.getConnection();
    const second = slow.getConnection();
    const held = await pendingSetup.promise;
    assert.equal(pool.peek(test.getConnectId()), undefined);
    held.finish(null, []);
    assert.equal(await first, held);
    assert.equal(await second, held);
    assert.equal(sockets.filter(s => s.current === "pending").length, 1);
    await assert.rejects(read(new SchemaNode("denied", test)), /no access/);
    assert.equal(sockets.at(-1).closed, true);
    assert.equal(pool.peek(test.getConnectId()), held);
    assert.equal(AvailabilityRegistry.get(test.getConnectId()).state, "online");
    assert.equal(await read(slow), "pending");
    pool.close(test.getConnectId());

    // The import path addresses a private session by its exact id, including cleanup.
    const privateSession = await pool.getConnection(a, { sessionId: "import_1" });
    const other = await pool.getConnection(a, { sessionId: "import_10" });
    const importing = a.execute("hold", "import_1");
    await tick();
    const { Console } = requireTs("src/common/Console.ts");
    const logged = [];
    const info = Console.info;
    Console.info = line => logged.push(line);
    assert.ok(QueryRunner.cancel("import_1"));
    Console.info = info;
    assert.match(logged.join(" "), /cancelled/);
    assert.doesNotMatch(logged.join(" "), /import_1/);
    await assert.rejects(importing, /Cancelled/);
    pool.removeConnection("import_1");
    assert.ok(privateSession.closed);
    assert.ok(other.isAlive());
    pool.removeConnection("import_10");
    assert.ok(other.closed);

    // Exercise the actual grid's Stop callback while both siblings are running.
    const { targetId } = requireTs("src/service/sessionKey.ts");
    const { QueryPage } = requireTs("src/service/result/query.ts");
    const actions = {};
    const messages = [];
    ViewManager.createWebviewPanel = async option => {
        const id = option.type === "Result:" + targetId(a, "a") ? "a" : "b";
        actions[id] = {};
        await option.eventHandler({
            panel: {},
            on(type, fn) { actions[id][type] = fn; return this; },
            emit(type, content) { messages.push({ view: id, type, content }); },
        });
    };
    const left = await a.getConnection();
    const right = await b.getConnection();
    const running = [QueryUnit.runQuery("hold", a, { viewId: "a" }), QueryUnit.runQuery("hold", b, { viewId: "b" })];
    await tick();
    actions.a.cancel();
    assert.ok(left.closed);
    assert.ok(right.isAlive());
    assert.equal(QueryRunner.active(sessionKey(b)).length, 1);
    right.finish(null, []);
    await Promise.all(running);
    assert.equal(pool.peek(mysql.getConnectId()), right);
    assert.equal(AvailabilityRegistry.get(mysql.getConnectId()).state, "online");
    assert.equal(await read(a), "first_db");
    assert.notEqual(await a.getConnection(), left);
    // Stop is also exposed while fetching a page, outside QueryUnit.runQuery.
    const paging = await a.getConnection();
    const pages = ["a", "b"].map(async id => {
        await QueryPage.send({ connection: id === "a" ? a : b, type: "DATA", queryOption: { viewId: id },
            res: { sql: "select hold", fields: [], data: [] } });
        // The init callback stamps the page with its own version.
        actions[id].init();
        return actions[id].next({ resultId: messages.at(-1).content.resultId, sql: "select hold", pageNum: 2, pageSize: 10 });
    });
    await tick();
    actions.a.cancel();
    assert.ok(paging.closed, "Stop must drop the blocked page fetch");
    assert.ok(right.isAlive());
    assert.equal(QueryRunner.active(sessionKey(b)).length, 1);
    right.finish(null, ["second_db"]);
    await Promise.all(pages);
    assert.match(messages.find(m => m.view === "a" && m.type === "ERROR").content.message, /Cancelled/);
    assert.deepEqual(messages.find(m => m.view === "b" && m.type === "NEXT_PAGE").content.data, ["second_db"]);
    assert.equal(await read(a), "first_db");

    // Cancel one export while its peer is still reading a different schema.
    const { ExportService } = requireTs("src/service/export/exportService.ts");
    const { Progress } = requireTs("src/common/progress.ts");
    const cancels = [];
    const run = Progress.run;
    Progress.run = (_, task, options) => {
        cancels.push(options.onCancel);
        return task({ report() {} });
    };
    vscodeStub.window.showSaveDialog = async () => ({ fsPath: "" });
    const exporter = new ExportService();
    const exports = [a, b].map(dbOption => exporter.export({ dbOption, sql: "hold", type: "csv" }));
    await tick();
    cancels[0]();
    assert.ok(right.isAlive());
    assert.equal(QueryRunner.active(sessionKey(b)).length, 1);
    cancels[1]();
    await Promise.all(exports);
    Progress.run = run;
    pool.close(mysql.getConnectId());

    // A pending schema must keep its shared port forward when a sibling fails or closes.
    const { NodeUtil } = requireTs("src/model/nodeUtil.ts");
    const ssh = new ConnectionNode("ssh", { dbType: "MySQL", host: "test", port: 3306, usingSSH: true,
        ssh: { host: "jump", port: 22, username: "user" } });
    let forwards = 0, closes = 0;
    pool.tunnelService.open = async () => {
        forwards++;
        await tick();
        return { port: 39999, close() { closes++; } };
    };
    const normal = new SchemaNode("normal", ssh);
    const pending = new SchemaNode("pending", ssh);
    const operation = pool.getConnection(pending, { sessionId: "import_2" });
    const active = pool.getConnection(normal, { sessionId: "import_3" });
    await Promise.all([active, assert.rejects(read(new SchemaNode("denied", ssh)), /no access/)]);
    await tick();
    assert.equal(NodeUtil.getTunnelPort(ssh.getConnectId()), 39999);
    pool.removeConnection("import_3");
    assert.equal(forwards, 1);
    assert.equal(closes, 0);
    sockets.find(socket => socket.current === "pending" && socket.isAlive()).finish(null, []);
    await operation;
    pool.removeConnection("import_2");
    assert.equal(closes, 1);
    assert.ok(sockets.every(socket => socket.closed));
    console.log("schemaSessions: cold/warm pairs, coalescing, failed setup, exact operation cleanup and Stop passed");
}

const watchdog = setTimeout(() => { throw Error("session check did not finish"); }, 10000);
main().then(() => clearTimeout(watchdog)).catch(error => { console.error(error); process.exit(1); });
