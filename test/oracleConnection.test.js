// The Oracle connector, driven by a fake oracledb module.
//
// The driver is native and only loads when a connection is opened, which is why the connector takes
// its module through a loader - the seam exists for exactly this. No server is needed to check the
// connect string, the timeouts, the transaction flag that decides autoCommit, and what happens when
// a connection dies.
const assert = require("assert");
const { EventEmitter } = require("events");
const { requireTs } = require("./testSetup");

const { OracleConnection } = requireTs("src/service/connect/oracleConnection.ts");

const fakeOracle = (options = {}) => {
    const calls = { getConnection: [], execute: [], closed: 0, committed: 0, rolledBack: 0 };
    const connection = {
        callTimeout: undefined,
        execute(sql, binds, executeOptions) {
            calls.execute.push({ sql, binds, options: executeOptions });
            return options.executeError
                ? Promise.reject(options.executeError)
                : Promise.resolve(options.executeResult || { rows: [], metaData: [] });
        },
        close() {
            calls.closed++;
            return Promise.resolve();
        },
        commit() {
            calls.committed++;
            return Promise.resolve();
        },
        rollback() {
            calls.rolledBack++;
            return Promise.resolve();
        },
    };
    const db = {
        OUT_FORMAT_OBJECT: 4002,
        getConnection(config) {
            calls.getConnection.push(config);
            return options.connectError ? Promise.reject(options.connectError) : Promise.resolve(connection);
        },
    };
    return { db, calls, connection, loader: () => db };
};

const node = (extra = {}) => ({ host: "db.example", user: "airdb", password: "secret", ...extra });
const connect = (connection) => new Promise((resolve) => connection.connect(resolve));
const query = (connection, sql, values) => new Promise((resolve) => {
    const done = (error, data, fields) => resolve({ error, data, fields });
    if (values === undefined) {
        connection.query(sql, done);
    } else {
        connection.query(sql, values, done);
    }
});
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function main() {
    // --- the connect string: host:port, with the service name when there is a database
    {
        const plain = new OracleConnection(node(), fakeOracle().loader);
        assert.strictEqual(plain.connectionConfig.connectString, "db.example:1521");
        assert.strictEqual(plain.connectionConfig.user, "airdb");
        assert.strictEqual(plain.connectionConfig.password, "secret");
        assert.strictEqual(plain.requestTimeout, 10000, "the default request timeout");

        const service = new OracleConnection(node({ database: "ORCLPDB1", port: "1522" }), fakeOracle().loader);
        assert.strictEqual(service.connectionConfig.connectString, "db.example:1522/ORCLPDB1");
    }

    // --- a connect timeout is seconds for oracledb, rounded up, never zero
    {
        const milliseconds = new OracleConnection(node({ connectTimeout: "2500" }), fakeOracle().loader);
        assert.strictEqual(milliseconds.connectionConfig.connectTimeout, 3);
        assert.strictEqual(milliseconds.connectionConfig.transportConnectTimeout, 3);
        const tiny = new OracleConnection(node({ connectTimeout: "100" }), fakeOracle().loader);
        assert.strictEqual(tiny.connectionConfig.connectTimeout, 1, "oracledb rejects a zero timeout");
        const none = new OracleConnection(node(), fakeOracle().loader);
        assert.strictEqual(none.connectionConfig.connectTimeout, undefined);
    }

    // --- connecting: the call timeout and liveness
    {
        const fake = fakeOracle();
        const connection = new OracleConnection(node({ requestTimeout: 3000 }), fake.loader);
        assert.strictEqual(connection.isAlive(), false, "no connection yet");
        assert.strictEqual(await connect(connection), null);
        assert.strictEqual(fake.calls.getConnection.length, 1);
        assert.strictEqual(fake.connection.callTimeout, 3000, "the request timeout is set on the session");
        assert.strictEqual(connection.isAlive(), true);

        const refused = fakeOracle({ connectError: new Error("ORA-12541: TNS:no listener") });
        const broken = new OracleConnection(node(), refused.loader);
        const error = await connect(broken);
        assert.match(error.message, /ORA-12541/);
        assert.strictEqual(broken.isAlive(), false, "a failed connect is not alive");
        assert.strictEqual(broken.dead, true);
    }

    // --- a query before connecting reports itself instead of throwing
    {
        const connection = new OracleConnection(node(), fakeOracle().loader);
        const result = await query(connection, "select 1 from dual");
        assert.match(result.error.message, /not initialized/);
        assert.strictEqual(result.data, undefined);
    }

    // --- a query: OUT_FORMAT_OBJECT, autoCommit outside a transaction, adapted fields
    {
        const fake = fakeOracle({
            executeResult: {
                rows: [{ ID: 1, NAME: "alpha" }],
                metaData: [{ name: "ID", dbTypeName: "NUMBER" }, { name: "NAME", dbTypeName: "VARCHAR2" }],
            },
        });
        const connection = new OracleConnection(node(), fake.loader);
        await connect(connection);
        const result = await query(connection, "select id, name from t", { id: 1 });
        assert.strictEqual(result.error, null);
        assert.deepStrictEqual(result.data, [{ ID: 1, NAME: "alpha" }]);
        assert.deepStrictEqual(result.fields.map((field) => field.name), ["ID", "NAME"]);
        const executed = fake.calls.execute[0];
        assert.strictEqual(executed.sql, "select id, name from t");
        assert.deepStrictEqual(executed.binds, { id: 1 });
        assert.strictEqual(executed.options.outFormat, 4002, "rows come back as objects");
        assert.strictEqual(executed.options.autoCommit, true, "a statement outside a transaction commits");

        // inside a transaction the connector must not commit behind the transaction's back
        connection.beginTransaction((transactionError) => assert.strictEqual(transactionError, null));
        await query(connection, "insert into t values (1)");
        assert.strictEqual(fake.calls.execute[1].options.autoCommit, false, "a transaction decides when to commit");
        await connection.commit();
        assert.strictEqual(fake.calls.committed, 1);
        // and after the commit a statement commits itself again
        await query(connection, "select 1 from dual");
        assert.strictEqual(fake.calls.execute[2].options.autoCommit, true);
    }

    // --- a DML answer carries the affected count
    {
        const fake = fakeOracle({ executeResult: { rowsAffected: 4 } });
        const connection = new OracleConnection(node(), fake.loader);
        await connect(connection);
        const result = await query(connection, "update t set a = 1");
        assert.deepStrictEqual(result.data, { affectedRows: 4 });
        assert.deepStrictEqual(result.fields, []);
    }

    // --- a driver error reaches the callback, and only a fatal one kills the connection
    {
        const fake = fakeOracle({ executeError: Object.assign(new Error("ORA-00942: table or view does not exist"), { errorNum: 942 }) });
        const connection = new OracleConnection(node(), fake.loader);
        await connect(connection);
        const result = await query(connection, "select * from nope");
        assert.match(result.error.message, /ORA-00942/);
        assert.strictEqual(connection.isAlive(), true, "a bad table does not kill the connection");

        const fatal = fakeOracle({ executeError: Object.assign(new Error("ORA-03113: end-of-file on communication channel"), { errorNum: 3113 }) });
        const dying = new OracleConnection(node(), fatal.loader);
        await connect(dying);
        const dead = await query(dying, "select 1 from dual");
        assert.match(dead.error.message, /ORA-03113/);
        assert.strictEqual(dying.isAlive(), false, "a broken channel does");
    }

    // --- the event mode: rows, the last-row flag, and end for an empty answer
    {
        const fake = fakeOracle({ executeResult: { rows: [{ A: 1 }, { A: 2 }], metaData: [{ name: "A" }] } });
        const connection = new OracleConnection(node(), fake.loader);
        await connect(connection);
        const events = [];
        const emitter = connection.query("select a from t");
        emitter.on("result", (row, last) => events.push({ row, last }));
        await settle();
        assert.strictEqual(events.length, 2);
        // the event mode is the "dump" shape: every value is a SQL literal, ready to be copied
        assert.deepStrictEqual(events[0].row, { A: "1" });
        assert.strictEqual(events[0].last, false);
        assert.strictEqual(events[1].last, true, "the last row says so");

        const empty = fakeOracle({ executeResult: { rows: [], metaData: [{ name: "A" }] } });
        const quiet = new OracleConnection(node(), empty.loader);
        await connect(quiet);
        let ended = 0;
        quiet.query("select a from t where 1 = 0").on("end", () => ended++);
        await settle();
        assert.strictEqual(ended, 1, "an empty answer ends");
    }

    // --- terminal driver promises must reach the caller, even on failure
    for (const action of ["commit", "rollback"]) {
        const fake = fakeOracle();
        const connection = new OracleConnection(node(), fake.loader);
        await assert.rejects(connection[action](), /not initialized/);
        await connect(connection);
        const ack = Promise.withResolvers();
        fake.connection[action] = () => ack.promise;
        connection.beginTransaction(error => assert.strictEqual(error, null));
        let settled = false;
        const result = connection[action]().finally(() => { settled = true; });
        await settle();
        assert.strictEqual(settled, false);
        assert.strictEqual(connection.inTransaction, true);
        const failure = Error(action + " rejected");
        ack.reject(failure);
        await assert.rejects(result, failure);
        assert.strictEqual(connection.inTransaction, false);
    }

    // --- end closes the session and marks the connection dead
    {
        const fake = fakeOracle();
        const connection = new OracleConnection(node(), fake.loader);
        await connect(connection);
        connection.end();
        assert.strictEqual(connection.isAlive(), false);
        await settle();
        assert.strictEqual(fake.calls.closed, 1);
        assert.strictEqual(connection.connection, null);
    }

    // --- the driver module is loaded once, lazily
    {
        let loads = 0;
        const fake = fakeOracle();
        const connection = new OracleConnection(node(), () => {
            loads++;
            return fake.db;
        });
        assert.strictEqual(loads, 0, "constructing a connection does not load the native driver");
        await connect(connection);
        await query(connection, "select 1 from dual");
        assert.strictEqual(loads, 1, "and the module is cached");
    }

    console.log("oracleConnection: connect string, timeouts, autoCommit, fatal errors, events, end");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
