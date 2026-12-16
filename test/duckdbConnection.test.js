// The DuckDB connection: rows, an empty answer, a failure, bind values and a transaction.
//
// DuckDB takes its database from a factory the constructor accepts, which is the seam this test
// uses: the connector is the real one, the driver is a fake that records what it was asked.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { DuckDBConnection } = requireTs("src/service/connect/duckdbConnection.ts");

const fakeDriver = () => {
    const driver = {
        opened: [],
        all: [],
        run: [],
        closed: 0,
        dbClosed: 0,
        answer: { rows: [] },
        failure: undefined,
        connectError: undefined,
        factoryError: undefined,
    };
    const connection = {
        async runAndReadAll(sql, args) {
            driver.all.push({ sql, args });
            if (driver.failure) throw driver.failure;
            return { convertRowObjects: () => driver.answer.rows };
        },
        run(sql) {
            driver.run.push(sql);
            return new Promise((resolve, reject) => {
                driver.answerTransaction = error => error ? reject(error) : resolve();
            });
        },
        closeSync() {
            driver.closed++;
        },
    };
    driver.factory = (dbPath) => {
        driver.opened.push(dbPath);
        if (driver.factoryError) {
            throw driver.factoryError;
        }
        return {
            connect() {
                if (driver.connectError) {
                    throw driver.connectError;
                }
                return connection;
            },
            closeSync() {
                driver.dbClosed++;
            },
        };
    };
    return driver;
};

const open = (driver, dbPath = "/tmp/demo.duckdb") => {
    const connector = new DuckDBConnection({ dbType: "DuckDB", dbPath }, driver.factory);
    return new Promise((resolve) => connector.connect((error) => resolve({ connector, error })));
};

const answer = (connector, sql, values) => new Promise((resolve) => {
    const callback = (error, result, fields) => resolve({ error, result, fields });
    if (values === undefined) {
        connector.query(sql, callback);
    } else {
        connector.query(sql, values, callback);
    }
});

async function main() {
    // --- a database without a path cannot be opened
    {
        const driver = fakeDriver();
        const { connector, error } = await open(driver, "");
        assert.ok(error instanceof Error);
        assert.match(error.message, /path/i);
        assert.strictEqual(connector.connected, false);
        assert.deepStrictEqual(driver.opened, [], "the driver is not asked for a file it does not have");
    }

    // --- a path opens the file and its connection
    {
        const driver = fakeDriver();
        const { connector, error } = await open(driver);
        assert.strictEqual(error, null);
        assert.strictEqual(connector.connected, true);
        assert.deepStrictEqual(driver.opened, ["/tmp/demo.duckdb"]);
    }

    // --- a driver that refuses to open is an error, not an exception
    {
        const driver = fakeDriver();
        driver.factoryError = new Error("not a database file");
        const { connector, error } = await open(driver);
        assert.strictEqual(error.message, "not a database file");
        assert.strictEqual(connector.connected, false);
    }

    // --- opening the native handles is asynchronous and may race with profile disposal
    {
        const driver = fakeDriver();
        const db = new DuckDBConnection({ dbPath: "test" }, driver.factory);
        const pending = new Promise(resolve => db.connect(resolve));
        db.end();
        assert.match((await pending).message, /not connected/i);
        assert.strictEqual(db.connected, false);
        assert.strictEqual(driver.closed, 1);
        assert.strictEqual(driver.dbClosed, 1);
        driver.connectError = new Error("connection refused");
        assert.match((await open(driver)).error.message, /connection refused/);
        assert.strictEqual(driver.dbClosed, 2);
    }

    // --- a select answers with rows and the fields of the first row
    {
        const driver = fakeDriver();
        const { connector } = await open(driver);
        driver.answer = { rows: [{ id: 1, name: "a" }, { id: 2, name: "b" }] };
        const { error, result, fields } = await answer(connector, "select * from t");
        assert.strictEqual(error, null);
        assert.deepStrictEqual(result, [{ id: 1, name: "a" }, { id: 2, name: "b" }]);
        assert.deepStrictEqual(fields.map((field) => field.name), ["id", "name"]);
        assert.ok(fields.every((field) => field.nullable === "YES"), "duckdb does not report nullability");
    }

    // --- an empty answer has no fields to guess from
    {
        const driver = fakeDriver();
        const { connector } = await open(driver);
        driver.answer = { rows: [] };
        const { result, fields } = await answer(connector, "select * from t where 0");
        assert.deepStrictEqual(result, []);
        assert.deepStrictEqual(fields, []);
    }

    // --- bind values go to the driver as one array
    {
        const driver = fakeDriver();
        const { connector } = await open(driver);
        driver.answer = { rows: [{ a: 1 }] };
        await answer(connector, "select ?", [1, "two"]);
        const call = driver.all[0];
        assert.strictEqual(call.sql, "select ?");
        assert.deepStrictEqual(call.args, [1, "two"]);

        driver.all.length = 0;
        await answer(connector, "select 1", "not-a-list");
        assert.strictEqual(driver.all[0].args, undefined, "a non-array is not passed as values");
    }

    // --- a failure reaches the caller
    {
        const driver = fakeDriver();
        const { connector } = await open(driver);
        driver.failure = new Error("Catalog Error: Table with name t does not exist");
        const { error } = await answer(connector, "select * from t");
        assert.strictEqual(error.message, "Catalog Error: Table with name t does not exist");
    }

    // --- without a callback the rows are streamed; an empty answer ends
    {
        const driver = fakeDriver();
        const { connector } = await open(driver);
        driver.answer = { rows: [{ id: 1 }, { id: 2 }] };
        const event = connector.query("select * from t");
        const received = [];
        let ended = false;
        event.on("result", (row, last) => received.push({ row, last }));
        event.on("end", () => { ended = true; });
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.strictEqual(received.length, 2);
        assert.strictEqual(received[1].last, true);
        assert.deepStrictEqual(received[0].row, { id: "1" }, "dump mode escapes the values");
        assert.strictEqual(ended, false, "a non-empty answer does not need an end event");

        driver.answer = { rows: [] };
        const empty = connector.query("select * from t where 0");
        let emptyEnded = false;
        empty.on("end", () => { emptyEnded = true; });
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.strictEqual(emptyEnded, true, "an empty answer ends the stream");
    }

    // --- transactions go to the connection object, and need one
    {
        const driver = fakeDriver();
        const before = new DuckDBConnection({ dbType: "DuckDB", dbPath: "/tmp/demo.duckdb" }, driver.factory);
        const notConnected = await new Promise((resolve) => before.beginTransaction(resolve));
        assert.match(notConnected.message, /not connected/i);

        const { connector } = await open(driver);
        let begun = false;
        connector.beginTransaction(error => { assert.strictEqual(error, null); begun = true; });
        assert.strictEqual(begun, false);
        driver.answerTransaction(null);
        await new Promise(resolve => setImmediate(resolve));
        assert.strictEqual(begun, true);
        for (const action of ["rollback", "commit"]) {
            let settled = false;
            const result = connector[action]().finally(() => { settled = true; });
            await new Promise(resolve => setImmediate(resolve));
            assert.strictEqual(settled, false);
            const failure = Error(action + " rejected");
            driver.answerTransaction(failure);
            await assert.rejects(result, failure);
        }
        assert.deepStrictEqual(driver.run, ["BEGIN", "ROLLBACK", "COMMIT"]);
    }

    // --- closing says so and closes both handles
    {
        const driver = fakeDriver();
        const { connector } = await open(driver);
        connector.end();
        assert.strictEqual(connector.connected, false);
        assert.strictEqual(driver.closed, 1);
        assert.strictEqual(driver.dbClosed, 1);
    }

    console.log("duckdbConnection: open, rows, empty answer, binds, failure, stream, transactions, close");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
