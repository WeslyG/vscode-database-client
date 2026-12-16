// The SQL Server connector: the config it builds from a connection, and the way it turns tedious
// events into rows. Neither needed a server - the driver is replaced by a fake, the same way the S3
// tests replace the client - and the file had no test at all.
const assert = require("assert");
const { EventEmitter } = require("events");
const path = require("path");
const { requireTs, root } = require("./testSetup");

// the connector requires the prebuilt tedious bundle at load time; a fake goes into the cache
// first, so nothing of the real driver is executed here
const tediousPath = require.resolve(path.join(root, "src", "bin", "tedious.js"));
class FakeRequest extends EventEmitter {
    constructor(sql, callback) {
        super();
        this.sql = sql;
        this.callback = callback;
    }
}
class FakeConnection {
    constructor(config) {
        this.config = config;
    }
    on() {
        return this;
    }
}
require.cache[tediousPath] = {
    id: tediousPath,
    filename: tediousPath,
    loaded: true,
    exports: { Connection: FakeConnection, Request: FakeRequest },
};

const { MSSqlConnnection } = requireTs("src/service/connect/mssqlConnection.ts");
const { pcStatus, IpoolConnection } = requireTs("src/service/connect/pool/poolConnection.ts");

const options = (extra = {}) => ({
    host: "db.example",
    port: "1433",
    user: "sa",
    password: "secret",
    database: "shop",
    connectTimeout: "3000",
    requestTimeout: "7000",
    ...extra,
});

// --- the config tedious receives, built from the connection form
{
    const connection = new MSSqlConnnection(options());
    assert.strictEqual(connection.config.server, "db.example");
    assert.strictEqual(connection.config.options.port, 1433, "the port is a number");
    assert.strictEqual(connection.config.options.instanceName, undefined);
    assert.strictEqual(connection.config.options.database, "shop");
    assert.strictEqual(connection.config.options.connectTimeout, 3000);
    assert.strictEqual(connection.config.options.requestTimeout, 7000);
    assert.strictEqual(connection.config.options.useUTC, false);
    assert.strictEqual(connection.config.options.trustServerCertificate, false);
    assert.strictEqual(connection.config.authentication.options.userName, "sa");
    assert.strictEqual(connection.config.authentication.options.password, "secret");
}
{
    const config = extra => new MSSqlConnnection(options(extra)).config.options;
    for (const values of [{}, { encrypt: true }, { encrypt: true, sslVerify: true }]) {
        const tls = config({ ...values, caPath: __filename });
        assert.strictEqual(tls.trustServerCertificate, false);
        assert.deepStrictEqual(tls.cryptoCredentialsDetails.ca, require("fs").readFileSync(__filename));
    }
    assert.strictEqual(config({ encrypt: true, sslVerify: false }).trustServerCertificate, true);
    const plain = config({ encrypt: false, useSSL: true, caPath: "missing" });
    assert.strictEqual(plain.encrypt, false);
    assert.strictEqual(plain.cryptoCredentialsDetails, undefined);
}
{
    // a named instance travels instead of the port: tedious rejects a config with both
    const connection = new MSSqlConnnection(options({ instanceName: "SQLEXPRESS" }));
    assert.strictEqual(connection.config.options.instanceName, "SQLEXPRESS");
    assert.strictEqual(connection.config.options.port, undefined, "no port when an instance is named");
}
{
    // the defaults a connection saved without timeouts gets
    const connection = new MSSqlConnnection({ host: "db", user: "sa" });
    assert.strictEqual(connection.config.options.connectTimeout, 5000);
    assert.strictEqual(connection.config.options.requestTimeout, 10000);
    assert.strictEqual(connection.config.authentication.type, "default", "the form's default auth type is sent explicitly");
    assert.strictEqual(connection.config.options.database, undefined, "no database means the login default");
}
{
    const connection = new MSSqlConnnection(options({ authType: "ntlm", domain: "CORP", encrypt: true }));
    assert.strictEqual(connection.config.authentication.type, "ntlm");
    assert.strictEqual(connection.config.authentication.options.domain, "CORP");
    assert.strictEqual(connection.config.options.encrypt, true);
}

// --- the pool, with a fake driver connection
const poolWith = (actual) => {
    const connection = new MSSqlConnnection(options());
    connection.connections = [new IpoolConnection(0, pcStatus.FREE)];
    connection.connections[0].actual = actual;
    connection.release = (entry) => {
        entry.status = pcStatus.FREE;
    };
    return connection;
};
const fakeDriver = (script) => {
    const driver = { executed: [], execSql(request) { this.executed.push(request.sql); script(request); } };
    return driver;
};
const metadata = (...names) => names.map((colName) => ({ colName, tableName: "dbo" }));
const row = (pairs) => Object.entries(pairs).map(([colName, value]) => ({ metadata: { colName }, value }));

// --- one result set: rows and their column descriptions
{
    const driver = fakeDriver((request) => {
        request.emit("columnMetadata", metadata("id", "name"));
        request.emit("row", row({ id: 1, name: "Ada" }));
        request.emit("row", row({ id: 2, name: "Bob" }));
        request.callback(null);
    });
    const connection = poolWith(driver);
    connection.query("SELECT * FROM users", (err, rows, fields) => {
        assert.strictEqual(err, null);
        assert.deepStrictEqual(rows, [{ id: 1, name: "Ada" }, { id: 2, name: "Bob" }]);
        assert.deepStrictEqual(fields.map((field) => field.name), ["id", "name"], "the column names are passed on");
        assert.deepStrictEqual(fields.map((field) => field.orgTable), ["dbo", "dbo"], "and the table they come from");
    });
    assert.deepStrictEqual(driver.executed, ["SELECT * FROM users"]);
}

// --- a date is formatted for the grid, not left as a Date object
{
    const driver = fakeDriver((request) => {
        request.emit("columnMetadata", metadata("created"));
        request.emit("row", row({ created: new Date(2026, 0, 2, 3, 4, 5) }));
        request.callback(null);
    });
    const connection = poolWith(driver);
    connection.query("SELECT created FROM t", (err, rows) => {
        assert.strictEqual(err, null);
        assert.strictEqual(rows[0].created, "2026-01-02 03:04:05", "a date becomes text");
    });
}

// --- dump mode quotes every value, which is what makes a row reusable as an INSERT
{
    const driver = fakeDriver((request) => {
        request.emit("columnMetadata", metadata("name"));
        request.emit("row", row({ name: "Ada" }));
        request.callback(null);
    });
    const connection = poolWith(driver);
    connection.dumpMode = true;
    connection.query("SELECT name FROM t", (err, rows) => {
        assert.strictEqual(err, null);
        assert.deepStrictEqual(rows[0], { name: "'Ada'" });
    });
}

// --- two result sets of one batch: the page reads them as a list of lists
{
    const driver = fakeDriver((request) => {
        request.emit("columnMetadata", metadata("a"));
        request.emit("row", row({ a: 1 }));
        request.emit("columnMetadata", metadata("b"));
        request.emit("row", row({ b: 2 }));
        request.callback(null);
    });
    const connection = poolWith(driver);
    connection.query("SELECT a FROM x; SELECT b FROM y", (err, rows, fields) => {
        assert.strictEqual(err, null);
        assert.deepStrictEqual(rows, [[{ a: 1 }], [{ b: 2 }]], "each result set keeps its own rows");
        assert.deepStrictEqual(fields.map((set) => set.map((field) => field.name)), [["a"], ["b"]]);
    });
}

// --- a DML statement reports how many rows it touched instead of a result set
for (const sql of ["insert into t values (1)", "  UPDATE t SET a = 1", "delete from t"]) {
    const driver = fakeDriver((request) => {
        request.emit("row", row({ ignored: 1 }));
        // tedious reports the affected rows as the second callback argument
        request.callback(null, 3);
    });
    const connection = poolWith(driver);
    connection.query(sql, (err, result) => {
        assert.strictEqual(err, null);
        assert.deepStrictEqual(result, { affectedRows: 3 }, `${sql} reports the affected rows, not the result set count`);
    });
}
{
    // a driver that reports no count falls back to the number of result sets, as before
    const driver = fakeDriver((request) => request.callback(null));
    const connection = poolWith(driver);
    connection.query("delete from t", (err, result) => {
        assert.strictEqual(err, null);
        assert.deepStrictEqual(result, { affectedRows: 0 });
    });
}

// --- an error from the driver reaches the callback
{
    const driver = fakeDriver((request) => {
        request.callback(new Error("Invalid object name 'nope'"));
    });
    const connection = poolWith(driver);
    connection.query("SELECT * FROM nope", (err, rows) => {
        assert.match(err.message, /Invalid object name/);
        assert.strictEqual(rows, null, "no rows are reported with an error");
    });
}

// --- a pool entry with no driver connection reports the reason instead of a TypeError
{
    const connection = poolWith(undefined);
    connection.lastError = new Error("Login failed for user 'sa'");
    connection.query("SELECT 1", (err) => {
        assert.match(err.message, /Login failed/, "the pool's last error is the answer");
    });
}

// --- liveness: a torn-down socket is not alive even though filling started
{
    const connection = poolWith(fakeDriver(() => {}));
    assert.strictEqual(connection.hasConnection(), true);
    assert.strictEqual(connection.isAlive(), true);
    connection.dead = true;
    assert.strictEqual(connection.isAlive(), false, "a dead connection is not alive");
    const empty = new MSSqlConnnection(options());
    assert.strictEqual(empty.hasConnection(), false);
    empty.probe().then((alive) => assert.strictEqual(alive, false, "no connection is not a probe"));
}

console.log("mssqlConnection: config for the driver, rows from events, dates, dump mode, batches and DML");
const { QueryRunner } = requireTs("src/service/connect/queryRunner.ts");
requireTs("src/service/secretStore.ts");
requireTs("src/model/database/connectionNode.ts");
const { QueryUnit } = requireTs("src/service/queryUnit.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const { QueryPage } = requireTs("src/service/result/query.ts");
const tick = () => new Promise(resolve => setImmediate(resolve));

function twoEntries() {
    const pool = new MSSqlConnnection(options());
    const calls = [], releases = [], closed = [];
    pool.connections = [1, 2].map((id, index) => {
        const entry = new IpoolConnection(index, pcStatus.FREE);
        const call = (verb, cb) => {
            calls.push([id, verb]);
            queueMicrotask(() => cb(null));
        };
        entry.actual = {
            beginTransaction(cb) { call("BEGIN", cb); },
            commitTransaction(cb) { call("COMMIT", cb); },
            rollbackTransaction(cb) { call("ROLLBACK", cb); },
            execSql(req) { call(req.sql, req.callback); },
            execSqlBatch(req) { call(req.sql, req.callback); },
            close() { closed.push(id); },
        };
        return entry;
    });
    const release = pool.release.bind(pool);
    pool.release = entry => { releases.push(entry.id + 1); release(entry); };
    return { pool, calls, releases, closed, driver: pool.connections[0].actual };
}

function panel() {
    const listeners = new Set();
    return {
        onDidDispose(fn) {
            listeners.add(fn);
            return { dispose: () => listeners.delete(fn) };
        },
        dispose() { for (const close of [...listeners]) close(); },
        listeners,
    };
}

function scriptPool() {
    const pool = new MSSqlConnnection(options());
    const calls = [], drivers = [], messages = [];
    pool.newConnection = done => {
        const driver = Object.assign(new EventEmitter(), {
            database: "shop",
            execSqlBatch(req) {
                calls.push([this.database, req.sql]);
                if (req.sql === "BEGIN TRAN") this.inTransaction = true;
                if (req.sql === "ROLLBACK" || req.sql === "COMMIT") this.inTransaction = false;
                if (req.sql === "USE tempdb") this.database = "tempdb";
                if (req.sql === "wait") this.finish = req.callback;
                else req.callback(null);
            },
            execSql(req) { this.execSqlBatch(req); },
            beginTransaction(cb) { this.inTransaction = true; cb(null); },
            commitTransaction(cb) { this.inTransaction = false; cb(null); },
            reset(cb) { this.database = "shop"; cb(null); },
            close() { this.closed = true; },
        });
        drivers.push(driver);
        done(null, driver);
    };
    ConnectionManager.getConnection = async () => pool;
    QueryPage.send = async m => messages.push(m);
    const run = (owner, sql, key = "script") =>
        QueryUnit.runQuery(sql, { key, dbType: "SqlServer" }, { viewId: "work" }, owner);
    return { pool, drivers, calls, messages, run };
}

async function interruptedFirstScript() {
    for (const reason of ["end", "callback", "timeout", "stop", "dispose"]) {
        const { pool, drivers, calls, messages, run } = scriptPool();
        const owner = panel();
        const timeout = QueryRunner.timeoutMs;
        if (reason === "timeout") QueryRunner.timeoutMs = () => 50;
        try {
            const running = run(owner, "BEGIN TRAN; INSERT first; wait; never");
            await tick();
            assert.strictEqual(drivers[0].inTransaction, true);
            assert.strictEqual(typeof drivers[0].finish, "function");
            const pending = [run(owner, "INSERT stale"), run(owner, "INSERT stale2")];
            // Stop targets every script on a connection. Other losses only affect this editor.
            if (reason !== "stop") pending.push(run(panel(), "other"));
            await tick();
            drivers[0].inTransaction = false; // Closing can erase the driver's descriptor.
            if (reason === "end") drivers[0].emit("end");
            if (reason === "callback") drivers[0].finish(Error("Connection closed before request completed."));
            if (reason === "stop") QueryRunner.cancel(QueryRunner.active()[0].connectionKey);
            if (reason === "dispose") owner.dispose();
            await Promise.all([running, ...pending]);
            await tick();
            const expected = ["BEGIN TRAN", "INSERT first", "wait"];
            if (reason !== "stop") expected.push("other");
            assert.deepStrictEqual(calls.map(c => c[1]), expected, reason);
            assert.strictEqual(drivers[0].closed, true);
            assert.strictEqual(pool.leases.size, 0);
            assert.strictEqual(pool.editors.size, 0);
            assert.strictEqual(owner.listeners.size, 0);
            assert.ok(!messages.some(m => m.type === "DML"));
            if (reason === "dispose") {
                assert.ok(!messages.some(m => m.type === "ERROR"));
                assert.strictEqual(MSSqlConnnection.lostEditors.get(owner)?.size, 0);
                continue;
            }
            assert.ok(messages.some(m => m.type === "ERROR" && m.res.sql === "wait"));
            if (reason === "stop") await run(owner, "INSERT stale");
            const blocked = messages.filter(m => m.type === "ERROR" && m.res.sql.startsWith("INSERT stale"));
            assert.strictEqual(blocked.length, reason === "stop" ? 3 : 2);
            for (const message of reason === "stop" ? blocked.slice(-1) : blocked) {
                assert.match(message.res.message, /transaction.*lost/i);
            }
            await run(owner, "explicit retry");
            assert.strictEqual(calls.at(-1)[1], "explicit retry");
        } finally {
            QueryRunner.timeoutMs = timeout;
        }
    }
    {
        const { drivers, run } = scriptPool();
        const before = MSSqlConnnection.lostViews.size;
        const first = run(undefined, "BEGIN TRAN; wait");
        await tick();
        drivers[0].emit("end");
        await first;
        const next = scriptPool();
        await next.run(undefined, "INSERT stale");
        assert.deepStrictEqual(next.calls, []);
        assert.match(next.messages.at(-1).res.message, /transaction.*lost/i);
        assert.strictEqual(MSSqlConnnection.lostViews.size, before);
    }
    for (const verb of ["COMMIT", "ROLLBACK"]) {
        const { drivers, messages, run } = scriptPool();
        const owner = panel();
        await run(owner, "BEGIN TRAN");
        drivers[0].reset = cb => cb(Error("reset failed"));
        await run(owner, verb + "; INSERT confirmed");
        await run(owner, "INSERT next");
        assert.strictEqual(drivers[0].closed, true);
        assert.deepStrictEqual(messages.slice(-4).map(m => m.type), ["RUN", "DML", "RUN", "DML"]);
    }
}

async function editorLifetime() {
    for (const answer of ["ok", "error", "timeout"]) {
        const { pool, drivers, run } = scriptPool();
        const entry = await pool.getConnection();
        pool.release(entry);
        const owner = panel();
        const timeout = QueryRunner.timeoutMs;
        QueryRunner.timeoutMs = () => 50;
        try {
            let ack;
            drivers[0].reset = cb => { ack = cb; };
            const script = run(owner, "USE tempdb");
            await tick();
            assert.strictEqual(entry.status, pcStatus.BUSY);
            assert.strictEqual(typeof ack, "function");
            if (answer !== "timeout") ack(answer === "ok" ? null : Error("reset failed"));
            await script;
            if (answer === "ok") assert.strictEqual(entry.status, pcStatus.FREE);
            else {
                assert.strictEqual(drivers[0].closed, true);
                ack(null);
                assert.strictEqual(pool.hasConnection(), false);
            }
            assert.strictEqual(pool.leases.size, 0);
            assert.strictEqual(owner.listeners.size, 0);
        } finally {
            QueryRunner.timeoutMs = timeout;
        }
    }
    {
        const { pool, calls, run } = scriptPool();
        await run(panel(), "USE tempdb; inside");
        await run(panel(), "outside");
        await QueryUnit.runBatch(pool, ["grid"]);
        assert.deepStrictEqual(calls, [["shop", "USE tempdb"], ["tempdb", "inside"], ["shop", "outside"], ["shop", "grid"]]);
    }
    {
        const { pool, drivers, calls, run } = scriptPool();
        const owner = panel();
        await run(owner, "BEGIN TRAN");
        const blocked = run(panel(), "wait");
        await tick();
        const queued = run(owner, "never");
        await tick();
        owner.dispose();
        drivers[1].finish(null);
        await Promise.all([blocked, queued]);
        await tick();
        assert.deepStrictEqual(calls.map(c => c[1]), ["BEGIN TRAN", "wait"]);
        assert.strictEqual(pool.editors.size, 0);
        assert.strictEqual(drivers[0].closed, true);
    }
    {
        const { pool, drivers, calls, run } = scriptPool();
        const owner = panel();
        const first = await pool.getConnection();
        const second = await pool.getConnection();
        const waiting = run(owner, "never");
        await tick();
        owner.dispose();
        pool.release(first);
        await waiting;
        await tick();
        assert.deepStrictEqual(calls, []);
        assert.strictEqual(owner.listeners.size, 0);
        assert.strictEqual(pool.leases.size, 0);
        pool.release(second);
        assert.strictEqual(drivers.length, 2);
    }
    for (const reconnect of [false, true]) {
        const old = scriptPool();
        const owner = panel();
        await old.run(owner, "BEGIN TRAN");
        if (!reconnect) await old.run(panel(), "other");
        old.drivers[0].emit("end");
        assert.strictEqual(old.pool.editors.size, 0, "a lost transaction cannot retain its lease");
        assert.strictEqual(old.pool.capacity, 2);
        assert.strictEqual(old.pool.leases.size, 0);
        assert.strictEqual(owner.listeners.size, 0);
        assert.strictEqual(old.pool.isAlive(), !reconnect);
        const next = reconnect ? scriptPool() : old;
        await next.run(panel(), "different editor");
        await next.run(owner, "different target", "other");
        await Promise.all([next.run(owner, "never"), next.run(owner, "never either")]);
        assert.match(next.messages.at(-1).res.message, /transaction.*lost/i);
        assert.ok(!next.calls.some(c => c[1].startsWith("never")));
        await next.run(owner, "explicit retry");
        assert.deepStrictEqual(next.calls.slice(-3).map(c => c[1]), ["different editor", "different target", "explicit retry"]);
    }
}

async function transactions() {
    await interruptedFirstScript();
    await editorLifetime();
    {
        const { pool, calls, releases, driver } = twoEntries();
        let ack;
        driver.commitTransaction = cb => { calls.push([1, "COMMIT"]); ack = cb; };
        let saved = false;
        const save = QueryUnit.runBatch(pool, ["one", "two"]).then(() => { saved = true; });
        await tick();
        assert.deepStrictEqual(releases, [], "BEGIN and the statements must retain the lease until COMMIT answers");
        assert.strictEqual(saved, false);
        await QueryRunner.run(pool, "outside");
        const transactionEntryIds = calls.slice(0, 4).map(([id]) => id);
        const unrelatedEntryId = calls.at(-1)[0];
        ack(null);
        await save;
        const releaseCount = releases.filter(id => id === 1).length;
        assert.deepEqual(transactionEntryIds,[1,1,1,1]); assert.equal(releaseCount,1); assert.equal(unrelatedEntryId,2)
        assert.deepStrictEqual(calls.map(([, verb]) => verb), ["BEGIN", "one", "two", "COMMIT", "outside"]);
    }
    {
        const pool = poolWith(undefined);
        pool.lastError = Error("login failed");
        await assert.rejects(QueryUnit.runBatch(pool, ["never"]), /login failed/);
    }
    {
        const { pool, driver, releases, closed, calls } = twoEntries();
        driver.commitTransaction = cb => cb(Error("no acknowledgement"));
        await assert.rejects(QueryUnit.runBatch(pool, ["one"]), /unknown.*verify.*no acknowledgement/i);
        assert.deepStrictEqual(closed, [1]);
        assert.deepStrictEqual(releases, []);
        await QueryRunner.run(pool, "other");
        assert.deepStrictEqual(calls, [[1, "BEGIN"], [1, "one"], [2, "other"]]);
    }
    for (const fails of [false, true]) {
        const { pool, driver, releases, closed } = twoEntries();
        let answer;
        driver.execSql = req => req.callback(Error("duplicate"));
        driver.rollbackTransaction = cb => { answer = cb; };
        const save = assert.rejects(QueryUnit.runBatch(pool, ["write"]), /duplicate/);
        await tick();
        assert.deepStrictEqual(releases, []);
        answer(fails ? Error("rollback failed") : null);
        await save;
        assert.deepStrictEqual(releases, fails ? [] : [1]);
        assert.deepStrictEqual(closed, fails ? [1] : []);
    }
    {
        const { pool, driver, releases, closed } = twoEntries();
        let reply;
        driver.commitTransaction = cb => { reply = cb; };
        const lost = assert.rejects(QueryUnit.runBatch(pool, ["write"]), /unknown.*verify/i);
        await tick();
        QueryRunner.retire(pool);
        pool.end();
        await lost;
        reply(null);
        assert.deepStrictEqual(releases, []);
        assert.deepStrictEqual(closed, [1, 2]);
    }
    {
        const { pool, calls } = twoEntries();
        const first = await pool.getConnection();
        const second = await pool.getConnection();
        const timeout = QueryRunner.timeoutMs;
        QueryRunner.timeoutMs = () => 25;
        try {
            await assert.rejects(QueryUnit.runBatch(pool, ["never"]), /checkout.*did not answer/);
        } finally {
            QueryRunner.timeoutMs = timeout;
        }
        pool.release(first);
        pool.release(second);
        await tick();
        assert.deepStrictEqual(calls, []);
        assert.strictEqual(first.status, pcStatus.FREE);
    }
    {
        const { pool, driver, calls, closed } = twoEntries();
        driver.execSql = req => req.callback(Error("connection lost"));
        await assert.rejects(QueryUnit.runBatch(pool, ["one", "never"]), /connection lost/);
        assert.deepStrictEqual(closed, [1]);
        await QueryRunner.run(pool, "still connected");
        assert.deepStrictEqual(calls, [[1, "BEGIN"], [2, "still connected"]]);
    }
    {
        const { pool, calls, closed } = twoEntries();
        const driver = id => ({
            execSqlBatch(req) {
                calls.push([id, req.sql]);
                if (req.sql === "BEGIN TRAN") this.inTransaction = true;
                if (req.sql === "ROLLBACK") this.inTransaction = false;
                req.callback(req.sql === "fail" ? Error("failed statement") : null);
            },
            reset(cb) { cb(null); },
            close() { closed.push(id); },
        });
        pool.connections.forEach((entry, i) => { entry.actual = driver(i + 1); });
        pool.newConnection = cb => cb(null, driver(3));
        ConnectionManager.getConnection = async () => pool;
        const messages = [];
        QueryPage.send = async m => messages.push(m);
        const node = { key: "script", dbType: "SqlServer" };
        const run = (panel, sql) => QueryUnit.runQuery(sql, node, { viewId: "shared" }, panel);
        const one = {};
        let dispose;
        const two = { onDidDispose(close) { dispose = close; return { dispose() {} }; } };
        await run(one, "BEGIN TRAN; first; fail; never");
        assert.match(messages.at(-1).res.message, /failed statement/);
        await run(two, "BEGIN TRAN; second");
        await run({}, "outside");
        await run(one, "inspect; ROLLBACK");
        assert.deepStrictEqual(calls, [[1, "BEGIN TRAN"], [1, "first"], [1, "fail"],
            [2, "BEGIN TRAN"], [2, "second"], [3, "outside"], [1, "inspect"], [1, "ROLLBACK"]]);
        dispose();
        assert.deepStrictEqual(closed, [2]);
    }
    console.log("mssqlConnection: checkout, commit, rollback, retirement and isolated editor sessions");
}
const deadline = setTimeout(() => { throw Error("SQL Server did not settle"); }, 8000);
transactions().then(() => clearTimeout(deadline)).catch(err => { console.error(err); process.exit(1); });
