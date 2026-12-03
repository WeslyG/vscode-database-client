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
    assert.strictEqual(connection.config.options.trustServerCertificate, true);
    assert.strictEqual(connection.config.authentication.options.userName, "sa");
    assert.strictEqual(connection.config.authentication.options.password, "secret");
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
