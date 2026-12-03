// The MongoDB query editor is not a query language: the text is JavaScript, evaluated in the
// extension host. That is a boundary worth pinning down, both so the code keeps the prefix it
// documents and so nobody assumes it is a sandbox.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const { MongoConnection } = requireTs("src/service/connect/mongoConnection.ts");

const connectionWith = (client) => {
    const connection = new MongoConnection({ host: "127.0.0.1", port: 27017, dbType: "MongoDB" });
    connection.client = client;
    return connection;
};
const run = (connection, sql) => new Promise((resolve) => {
    connection.query(sql, (error, result) => resolve({ error, result }));
});

(async () => {
    // --- the text after `this.client.` is evaluated against the driver client
    {
        const client = { db: (name) => ({ name, count: () => 42 }) };
        const { error, result } = await run(connectionWith(client), "db('demo').count()");
        assert.ifError(error);
        assert.strictEqual(result, 42, "the expression is evaluated with the client in front");
    }

    // --- an error in the text reaches the callback as an Error, not as a crash
    {
        const client = { db: () => { throw new Error("no such database"); } };
        const { error } = await run(connectionWith(client), "db('missing').count()");
        assert.ok(error instanceof Error, "a failing expression comes back as an error");
        assert.match(error.message, /no such database/);
    }

    // --- `show dbs` is the one text that is not evaluated: it is the admin command
    {
        const client = { db: () => ({ admin: () => ({ listDatabases: async () => ({ databases: [{ name: "demo" }] }) }) }) };
        const { error, result } = await run(connectionWith(client), "show dbs");
        assert.ifError(error);
        assert.deepStrictEqual(result, [{ Database: "demo" }]);
    }

    // --- the documented boundary is real: the text runs with the privileges of the extension
    // host, so `process` is reachable from a query. If this ever stops being true the comment and
    // the documentation have to change with it.
    {
        const client = {};
        const { error, result } = await run(connectionWith(client), "constructor.constructor('return process.pid')()");
        assert.ifError(error);
        assert.strictEqual(result, process.pid, "a query can read the extension host's process: this is not a sandbox");
    }

    // --- and the code and the documentation say so
    {
        const source = read(path.join("src", "service", "connect", "mongoConnection.ts"));
        assert.match(source, /eval\('this\.client\.' \+ sql\)/, "the connector evaluates the text with the client in front");
        assert.match(source, /not a sandbox/i, "the site says the text is not sandboxed");
        assert.match(source, /extension host process/, "and where it runs");
        assert.match(source, /Nothing from the database, from a file/, "and where the text may come from");

        const docs = read(path.join("docs", "database-support.md"));
        assert.match(docs, /### Граница доверия: запрос MongoDB — это JavaScript/, "the documentation has the section");
        assert.match(docs, /исполняется \*\*в процессе extension host\*\*/, "it says where the text runs");
        assert.match(docs, /не\s+даёт.*изоляции|изоляции/s, "it says what the boundary does not give");
        assert.match(docs, /вставленную shell-команду/, "and compares a pasted query to a pasted shell command");
    }

    console.log("mongoQueryBoundary: the query text is JavaScript in the extension host, errors come back as errors, and both the code and the docs say it is not a sandbox");
})();
