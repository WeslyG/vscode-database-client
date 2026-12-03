// The SQLite connection: what it hands back for a query, a write, a transaction and a failure.
//
// SQLite needs no server - the file is the database - so this connector is thin and easy to get
// wrong in the same three places as every other one: the shape of a write's answer, the dump mode
// used for very large results, and a failed open. The driver is stubbed; the connector is the real
// one, loaded through the module boundary it already has.
const assert = require("assert");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const driver = {
    created: [],
    queried: [],
    begun: 0,
    rolledBack: 0,
    committed: 0,
    closed: 0,
    nextResult: undefined,
    nextError: undefined,
};

class FakeSQLite {
    constructor(dbPath) {
        this.dbPath = dbPath;
        driver.created.push(dbPath);
    }
    async query(sql, values) {
        driver.queried.push({ sql, values });
        if (driver.nextError) {
            throw driver.nextError;
        }
        return driver.nextResult;
    }
    begin() {
        driver.begun++;
    }
    rollback() {
        driver.rolledBack++;
    }
    commit() {
        driver.committed++;
    }
    close() {
        driver.closed++;
    }
}

const stub = (relativePath, exports) => {
    const file = require.resolve(path.join(root, relativePath));
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
stub("src/service/connect/sqlite/index.ts", { __esModule: true, default: FakeSQLite });

const { SqliteConnection } = requireTs("src/service/connect/sqliteConnection.ts");

const answer = (connection, sql, values) => new Promise((resolve) => {
    const callback = (error, result, fields) => resolve({ error, result, fields });
    if (values === undefined) {
        connection.query(sql, callback);
    } else {
        connection.query(sql, values, callback);
    }
});

async function main() {
    // --- a database without a path cannot be opened
    {
        const connection = new SqliteConnection({ dbType: "SQLite" });
        const error = await new Promise((resolve) => connection.connect(resolve));
        assert.ok(error instanceof Error);
        assert.match(error.message, /path/i, "the message says the path is missing");
        assert.strictEqual(connection.connected, false, "it is not connected");
    }

    // --- a path is enough: there is no server to wait for
    {
        driver.created.length = 0;
        const connection = new SqliteConnection({ dbType: "SQLite", dbPath: "/tmp/demo.db" });
        assert.deepStrictEqual(driver.created, ["/tmp/demo.db"], "the driver is given the file");
        const error = await new Promise((resolve) => connection.connect(resolve));
        assert.strictEqual(error, null);
        assert.strictEqual(connection.connected, true);
    }

    // --- a select answers with its rows and fields
    {
        driver.nextResult = { sql: "select 1", fields: [{ name: "id" }], rows: [{ id: 1 }] };
        const connection = new SqliteConnection({ dbType: "SQLite", dbPath: "/tmp/demo.db" });
        const { error, result, fields } = await answer(connection, "select 1");
        assert.strictEqual(error, null);
        assert.deepStrictEqual(result, [{ id: 1 }]);
        assert.deepStrictEqual(fields, [{ name: "id" }]);
    }

    // --- a write answers with its count, which is what the query page reports
    {
        driver.queried.length = 0;
        driver.nextResult = { sql: "update t set a = 1", fields: [], rows: [], affectedRows: 3, lastInsertRowid: 7 };
        const connection = new SqliteConnection({ dbType: "SQLite", dbPath: "/tmp/demo.db" });
        const { error, result } = await answer(connection, "update t set a = 1");
        assert.strictEqual(error, null);
        assert.deepStrictEqual(result, { affectedRows: 3, lastInsertRowid: 7 },
            "a write is a count, not a grid");
        assert.deepStrictEqual(driver.queried[0].values, undefined, "no bind list, no bind list");
    }

    // --- a write that changed nothing still answers with zero
    {
        driver.nextResult = { sql: "delete from t where 0", fields: [], rows: [], affectedRows: 0, lastInsertRowid: 0 };
        const connection = new SqliteConnection({ dbType: "SQLite", dbPath: "/tmp/demo.db" });
        const { result } = await answer(connection, "delete from t where 0");
        assert.deepStrictEqual(result, { affectedRows: 0, lastInsertRowid: 0 },
            "zero rows is a write, not a missing answer");
    }

    // --- a bind list is passed through; anything else is not a bind list
    {
        driver.queried.length = 0;
        driver.nextResult = { sql: "select ?", fields: [{ name: "?" }], rows: [{ "?": 1 }] };
        const connection = new SqliteConnection({ dbType: "SQLite", dbPath: "/tmp/demo.db" });
        await answer(connection, "select ?", [1]);
        assert.deepStrictEqual(driver.queried[0].values, [1], "an array is a bind list");
        driver.queried.length = 0;
        await answer(connection, "select 1", "not-a-list");
        assert.strictEqual(driver.queried[0].values, undefined, "a non-array is not passed as values");
    }

    // --- several statements in one answer come back as they are
    {
        const many = [{ sql: "insert", fields: [], rows: [], affectedRows: 1 }, { sql: "select", fields: [{ name: "a" }], rows: [{ a: 1 }] }];
        driver.nextResult = many;
        const connection = new SqliteConnection({ dbType: "SQLite", dbPath: "/tmp/demo.db" });
        const { result } = await answer(connection, "insert; select");
        assert.deepStrictEqual(result, many);
    }

    // --- without a callback the rows are streamed, with the last flag on the last one
    {
        driver.nextResult = { sql: "select", fields: [{ name: "id" }], rows: [{ id: 1 }, { id: 2 }] };
        const connection = new SqliteConnection({ dbType: "SQLite", dbPath: "/tmp/demo.db" });
        const event = connection.query("select * from t");
        const received = [];
        event.on("result", (row, last) => received.push({ row, last }));
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.strictEqual(received.length, 2, "one event per row");
        assert.strictEqual(received[0].last, false);
        assert.strictEqual(received[1].last, true, "the last row says so");
        assert.deepStrictEqual(received[0].row, { id: "1" }, "dump mode escapes the values");
    }

    // --- a failure reaches the caller
    {
        driver.nextError = new Error("no such table: nope");
        const connection = new SqliteConnection({ dbType: "SQLite", dbPath: "/tmp/demo.db" });
        const { error } = await answer(connection, "select * from nope");
        assert.ok(error instanceof Error);
        assert.strictEqual(error.message, "no such table: nope");
        driver.nextError = undefined;
    }

    // --- transactions go to the driver, and a refused begin is an error, not an exception
    {
        driver.begun = driver.rolledBack = driver.committed = 0;
        const connection = new SqliteConnection({ dbType: "SQLite", dbPath: "/tmp/demo.db" });
        const begun = await new Promise((resolve) => connection.beginTransaction(resolve));
        assert.strictEqual(begun, null);
        connection.rollback();
        connection.commit();
        assert.deepStrictEqual([driver.begun, driver.rolledBack, driver.committed], [1, 1, 1]);

        const refusing = new SqliteConnection({ dbType: "SQLite", dbPath: "/tmp/demo.db" });
        driver.beginError = new Error("cannot start a transaction within a transaction");
        FakeSQLite.prototype.begin = () => {
            throw driver.beginError;
        };
        const failed = await new Promise((resolve) => refusing.beginTransaction(resolve));
        assert.strictEqual(failed, driver.beginError, "the error is handed over as an Error");
        delete FakeSQLite.prototype.begin;
    }

    // --- closing says so and closes the file
    {
        driver.closed = 0;
        const connection = new SqliteConnection({ dbType: "SQLite", dbPath: "/tmp/demo.db" });
        connection.connected = true;
        connection.end();
        assert.strictEqual(connection.connected, false);
        assert.strictEqual(driver.closed, 1);
    }

    console.log("sqliteConnection: open, select, write, zero rows, binds, stream, failure, transactions, close");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
