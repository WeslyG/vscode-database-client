// Every connector has to answer beginTransaction(). Three of them (mongo, redis, elastic)
// answered nothing at all, which left QueryUnit.runStatements waiting on a promise that
// could never settle: "run all" on those databases simply did nothing, forever. The base
// classes in connection.ts now decide the answer once, so this file pins that contract.
const assert = require("assert");
const { requireTs } = require("./testSetup");

// The connectors come first: they pull the model in, and loading connection.ts before them
// leaves the model half-initialised (the circular import resolves against an empty Node).
const { MongoConnection } = requireTs("src/service/connect/mongoConnection.ts");
const { RedisConnection } = requireTs("src/service/connect/redisConnection.ts");
const {
    NoTransactionConnection,
    NonAtomicTransactionConnection,
    StatementTransactionConnection,
} = requireTs("src/service/connect/connection.ts");

/** The smallest connector: no driver, just the transaction surface. */
class Bare extends NonAtomicTransactionConnection {
    constructor() {
        super();
        this.statements = [];
    }

    query(sql, callback) {
        this.statements.push(sql);
        if (callback) callback(null);
    }

    connect(callback) {
        callback(null);
    }

    end() {
        this.connected = false;
    }
}

class BareNoTransaction extends NoTransactionConnection {
    constructor() {
        super("Test");
    }

    query() {}

    connect(callback) {
        callback(null);
    }

    end() {}
}

class BareStatements extends StatementTransactionConnection {
    constructor() {
        super();
        this.statements = [];
    }

    query(sql, callback) {
        this.statements.push(sql);
        if (callback) callback(null);
    }

    connect(callback) {
        callback(null);
    }

    end() {}
}

function begin(connection) {
    let error = "callback was never called";
    connection.beginTransaction((err) => {
        error = err;
    });
    return error;
}

async function test() {
    // --- an engine without transactions says so instead of staying silent
    const unsupported = new BareNoTransaction();
    const refusal = begin(unsupported);
    assert.ok(refusal instanceof Error, "beginTransaction must answer");
    assert.match(refusal.message, /Test connection does not support transactions/);
    // and the no-op halves must not throw
    unsupported.rollback();
    unsupported.commit();

    // --- a connector that can run a batch but not undo it
    const nonAtomic = new Bare();
    assert.strictEqual(begin(nonAtomic), null, "non-atomic begin resolves");
    nonAtomic.rollback();
    nonAtomic.commit();
    assert.deepStrictEqual(nonAtomic.statements, [], "non-atomic transactions run no statements");
    const { CassandraConnection } = requireTs("src/service/connect/cassandraConnection.ts");
    const { TDengineConnection } = requireTs("src/service/connect/tdengineConnection.ts");
    const { Neo4jConnection } = requireTs("src/service/connect/neo4jConnection.ts");
    for (const connection of [nonAtomic, ...[CassandraConnection, TDengineConnection, Neo4jConnection]
        .map(Driver => Object.create(Driver.prototype))]) {
        await assert.rejects(connection.withTransaction(async () => assert.fail("no partial writes")), /atomic saves/);
    }
    await assert.rejects(unsupported.withTransaction(async () => assert.fail("no partial writes")), /does not support transactions/);

    // --- a connector that speaks BEGIN / ROLLBACK / COMMIT
    const statements = new BareStatements();
    assert.strictEqual(begin(statements), null);
    await statements.rollback();
    await statements.commit();
    assert.deepStrictEqual(statements.statements, ["BEGIN", "ROLLBACK", "COMMIT"]);

    const { QueryRunner } = requireTs("src/service/connect/queryRunner.ts");
    let captured;
    const value = await statements.withTransaction(async tx => {
        captured = tx;
        await QueryRunner.run(tx, "inside");
        return 17;
    });
    assert.strictEqual(value, 17);
    await assert.rejects(QueryRunner.run(captured, "outside"), /dead/);
    assert.deepStrictEqual(statements.statements.slice(-3), ["BEGIN", "inside", "COMMIT"]);
    const { DriverTimeout } = requireTs("src/service/connect/connectSupport.ts");
    const silent = new BareStatements();
    silent.beginTransaction = () => {};
    const timeout = QueryRunner.timeoutMs;
    QueryRunner.timeoutMs = () => 25;
    try {
        await assert.rejects(silent.withTransaction(async () => assert.fail("no work")), DriverTimeout);
        await assert.rejects(QueryRunner.run(silent, "later"), /dead/);
    } finally {
        QueryRunner.timeoutMs = timeout;
    }

    for (const action of ["commit", "rollback"]) {
        let answer;
        statements.query = (sql, callback) => { answer = callback; };
        const failure = Error(action + " rejected");
        const result = statements[action]();
        assert.equal(typeof result.then, "function");
        answer(failure);
        await assert.rejects(result, failure);
    }

    // --- the default liveness check is the flag, and dead wins over connected
    const live = new Bare();
    assert.strictEqual(live.isAlive(), false, "not connected yet");
    live.connected = true;
    assert.strictEqual(live.isAlive(), true);
    live.dead = true;
    assert.strictEqual(live.isAlive(), false, "a dead connection is never alive");

    // --- the real connectors that used to hang now answer with their own name
    // Elasticsearch is left out on purpose: requiring esConnection.ts from a bare node
    // process trips the model's circular import, and the base class is covered above.
    for (const [Connection, name] of [
        [MongoConnection, "MongoDB"],
        [RedisConnection, "Redis"],
    ]) {
        const connection = new Connection({ host: "127.0.0.1", port: 1, dbType: name });
        const error = begin(connection);
        assert.ok(error instanceof Error, `${name} must answer beginTransaction`);
        assert.match(error.message, new RegExp(`${name} connection does not support transactions`));
    }

    console.log("connectionTransactions: unsupported, non-atomic and statement transactions");
}

test().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
