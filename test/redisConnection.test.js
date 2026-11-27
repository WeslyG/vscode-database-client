// A Redis command has to reach the server with one argument per parameter, and the
// result has to arrive as rows the grid can draw. Both were wrong: the connector called
// ioredis with the argument array in one slot, so `SET key value` reached the server as
// `SET key value ""` and failed with a syntax error.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { RedisConnection } = requireTs("src/service/connect/redisConnection.ts");

/** Records what the connector asks the driver to do. */
class FakeClient {
    constructor(result) {
        this.result = result;
        this.calls = [];
    }

    call(command, ...args) {
        this.calls.push({ command, args });
        return Promise.resolve(this.result);
    }

    quit() {
        this.quitCalled = true;
        return Promise.resolve();
    }
}

function connectWith(result) {
    const connection = new RedisConnection({ host: "127.0.0.1", port: 6379, dbType: "Redis" });
    const client = new FakeClient(result);
    connection.client = client;
    connection.conneted = true;
    return { connection, client };
}

function run(connection, sql) {
    return new Promise((resolve, reject) => {
        connection.query(sql, (err, rows) => (err ? reject(err) : resolve(rows)));
    });
}

async function test() {
    // 1. the arguments are spread, not passed as one array
    {
        const { connection, client } = connectWith("OK");
        await run(connection, "SET mykey hello");
        assert.deepStrictEqual(client.calls[0], { command: "SET", args: ["mykey", "hello"] });
    }

    // 2. extra whitespace does not become an empty argument
    {
        const { connection, client } = connectWith("OK");
        await run(connection, "  SET   mykey   hello  ");
        assert.deepStrictEqual(client.calls[0], { command: "SET", args: ["mykey", "hello"] });
    }

    // 3. a command with no arguments still works
    {
        const { connection, client } = connectWith(1);
        await run(connection, "PING");
        assert.deepStrictEqual(client.calls[0], { command: "PING", args: [] });
    }

    // 4. a scalar becomes one row with a named cell
    {
        const { connection } = connectWith("hello");
        assert.deepStrictEqual(await run(connection, "GET mykey"), [{ value: "hello" }]);
    }

    // 5. an object answer stays one row
    {
        const { connection } = connectWith({ field: "value" });
        assert.deepStrictEqual(await run(connection, "HGETALL hash"), [{ field: "value" }]);
    }

    // 6. a list answer becomes one row per element
    {
        const { connection } = connectWith(["a", "b"]);
        assert.deepStrictEqual(await run(connection, "LRANGE list 0 -1"), [{ value: "a" }, { value: "b" }]);
    }

    // 7. a list of objects keeps its cells
    {
        const { connection } = connectWith([{ name: "a" }]);
        assert.deepStrictEqual(await run(connection, "X"), [{ name: "a" }]);
    }

    // 8. an error reaches the caller instead of becoming an unhandled rejection
    {
        const connection = new RedisConnection({ host: "127.0.0.1", port: 6379, dbType: "Redis" });
        connection.client = { call: () => Promise.reject(new Error("ERR unknown command")), quit: () => Promise.resolve() };
        connection.conneted = true;
        await assert.rejects(() => run(connection, "NOPE"), /unknown command/);
    }

    // 9. end() actually closes the socket: a live connection kept the event loop open
    {
        const { connection, client } = connectWith("OK");
        connection.end();
        assert.strictEqual(client.quitCalled, true, "end() must close the driver");
        assert.strictEqual(connection.isAlive(), false);
    }

    console.log("redisConnection: commands are spread, results are rows, end() closes");
}

test().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
