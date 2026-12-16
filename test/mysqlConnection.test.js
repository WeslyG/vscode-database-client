// The MySQL connection: the driver options it asks for, how it types values, and when it is dead.
//
// MySQL is the most used engine, and its connector decides three things that are easy to get wrong
// and invisible until a real query runs: the connection options (timeouts, big numbers, multiple
// statements), the type cast that turns driver values into strings - and into JSON in dump mode -
// and the liveness flag, which is what the tree shows as a red or green connection.
const assert = require("assert");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const driver = {
    configs: [],
    queried: [],
    connected: 0,
    begun: 0,
    rolledBack: 0,
    committed: 0,
    ended: 0,
    handlers: {},
};

const fakeConnection = () => ({
    state: "disconnected",
    query(options, values, callback) {
        // a one-argument call is the dump path: mysql2 hands back its own emitter
        if (arguments.length === 1) {
            return this;
        }
        driver.queried.push({ options, values });
        if (typeof values === "function") {
            values(undefined, [{ id: 1 }], [{ name: "id" }]);
            return;
        }
        callback?.(undefined, [{ id: 1 }], [{ name: "id" }]);
    },
    connect(callback) {
        driver.connected++;
        this.state = "authenticated";
        // mysql2 sets these two when the login succeeds; the connector reads them for liveness
        this.authorized = true;
        callback(null);
    },
    on(event, handler) {
        driver.handlers[event] = handler;
    },
    beginTransaction(callback) {
        driver.begun++;
        callback(null);
    },
    rollback(callback) {
        driver.rolledBack++;
        driver.answer = callback;
    },
    commit(callback) {
        driver.committed++;
        driver.answer = callback;
    },
    end() {
        driver.ended++;
    },
});

const mysqlStub = {
    createConnection: (config) => {
        driver.configs.push(config);
        const connection = fakeConnection();
        driver.connection = connection;
        return connection;
    },
};
const mysqlFile = require.resolve("mysql2");
require.cache[mysqlFile] = { id: mysqlFile, filename: mysqlFile, loaded: true, exports: mysqlStub };

const { MysqlConnection } = requireTs("src/service/connect/mysqlConnection.ts");

const node = (extra = {}) => ({
    dbType: "MySQL",
    host: "db.example.com",
    port: 3306,
    user: "app",
    password: "secret",
    database: "shop",
    timezone: "+00:00",
    ...extra,
});

async function main() {
    // --- the options the driver is given
    {
        driver.configs.length = 0;
        new MysqlConnection(node());
        const config = driver.configs[0];
        assert.strictEqual(config.host, "db.example.com");
        assert.strictEqual(config.port, 3306);
        assert.strictEqual(config.user, "app");
        assert.strictEqual(config.database, "shop");
        assert.strictEqual(config.timezone, "+00:00");
        assert.strictEqual(config.multipleStatements, true, "a script can be pasted as one query");
        assert.strictEqual(config.dateStrings, true, "dates come back as the server wrote them");
        assert.strictEqual(config.supportBigNumbers, true);
        assert.strictEqual(config.bigNumberStrings, true, "a big id does not lose its last digits");
        assert.strictEqual(config.connectTimeout, 5000, "the default timeout");
        assert.strictEqual(config.ssl, undefined, "no TLS configured, no TLS asked for");

        driver.configs.length = 0;
        new MysqlConnection(node({ connectTimeout: 900 }));
        assert.strictEqual(driver.configs[0].connectTimeout, 900, "a configured timeout wins");
    }

    // --- a value is a string, a BIT is a boolean, and dump mode is JSON
    {
        const connection = new MysqlConnection(node());
        const config = driver.configs[driver.configs.length - 1];
        const textField = { type: "VAR_STRING", buffer: () => Buffer.from("hello") };
        assert.strictEqual(config.typeCast(textField, () => "next"), "hello", "a normal value is its text");
        assert.strictEqual(config.typeCast({ type: "VAR_STRING", buffer: () => null }, () => "next"), undefined,
            "a null stays null");

        assert.strictEqual(connection.bitToBoolean(Buffer.from([1])), true);
        assert.strictEqual(connection.bitToBoolean(Buffer.from([0])), false);
        assert.strictEqual(connection.bitToBoolean(null), null);
        assert.strictEqual(config.typeCast({ type: "BIT", buffer: () => Buffer.from([1]) }, () => "next"), true,
            "a BIT column is a boolean, not a byte");
    }

    // --- liveness follows the driver's state and its events
    {
        const connection = new MysqlConnection(node());
        assert.strictEqual(connection.isAlive(), false, "not connected yet");
        connection.connect(() => {});
        assert.strictEqual(driver.connected, 1);
        assert.strictEqual(connection.isAlive(), true, "authenticated is alive");
        driver.connection.state = "authorized";
        assert.strictEqual(connection.isAlive(), true, "so is authorized");
        driver.connection.state = "disconnected";
        driver.connection.authorized = false;
        assert.strictEqual(connection.isAlive(), false, "a closed connection is not alive");

        driver.connection.state = "authenticated";
        driver.connection.authorized = true;
        driver.handlers["error"]();
        assert.strictEqual(connection.isAlive(), false, "an error marks it dead");
        driver.connection.state = "authenticated";
        driver.connection.authorized = true;
        driver.handlers["end"]();
        assert.strictEqual(connection.isAlive(), false, "so does the driver ending");
        connection.end();
        assert.strictEqual(driver.ended, 1);
        assert.strictEqual(connection.isAlive(), false, "an ended connection is dead even if the state says otherwise");
    }

    // --- a query carries its SQL, its values and the local-infile hook
    {
        driver.queried.length = 0;
        const connection = new MysqlConnection(node());
        const answer = await new Promise((resolve) => connection.query("select 1", (error, result, fields) => resolve({ error, result, fields })));
        const call = driver.queried[0];
        assert.strictEqual(call.options.sql, "select 1");
        assert.strictEqual(typeof call.options.infileStreamFactory, "function", "LOAD DATA LOCAL INFILE needs the hook");
        // mysql2 takes the callback as the second argument when there are no values, which is what
        // the connector passes
        assert.strictEqual(typeof call.values, "function", "no values: the callback is the second argument");
        assert.deepStrictEqual(answer.result, [{ id: 1 }]);
        assert.deepStrictEqual(answer.fields, [{ name: "id" }], "the driver's fields are passed through");

        driver.queried.length = 0;
        await new Promise((resolve) => connection.query("select ?", [7], resolve));
        assert.deepStrictEqual(driver.queried[0].values, [7]);
    }

    // --- a dump takes the rows as they come, not as an array
    {
        const connection = new MysqlConnection(node());
        const event = connection.streamQuery("select * from t");
        assert.strictEqual(event, driver.connection, "the driver's own emitter is handed back");
    }

    // --- transactions go to the driver
    {
        driver.begun = driver.rolledBack = driver.committed = 0;
        const connection = new MysqlConnection(node());
        const begun = await new Promise((resolve) => connection.beginTransaction(resolve));
        assert.strictEqual(begun, null);
        for (const action of ["rollback", "commit"]) {
            let settled = false;
            const result = connection[action]().finally(() => { settled = true; });
            await new Promise(resolve => setImmediate(resolve));
            assert.strictEqual(settled, false);
            const failure = Error(action + " rejected");
            driver.answer(failure);
            await assert.rejects(result, failure);
        }
        assert.deepStrictEqual([driver.begun, driver.rolledBack, driver.committed], [1, 1, 1]);
    }

    console.log("mysqlConnection: driver options, type casting, liveness, query, stream, transactions");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
