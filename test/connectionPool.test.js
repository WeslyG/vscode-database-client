// A pooled driver that cannot connect used to retry by calling straight back into
// createConnection: a synchronous throw recursed until the stack overflowed and took the
// extension host with it, and an asynchronous failure spun with no pause. Both are bounded
// and spaced out now, and the reason is kept so the caller can report it.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { ConnectionPool } = requireTs("src/service/connect/pool/connectionPool.ts");
const { pcStatus } = requireTs("src/service/connect/pool/poolConnection.ts");

class ThrowingPool extends ConnectionPool {
    constructor() {
        super();
        this.attempts = 0;
    }
    newConnection() {
        this.attempts++;
        throw new Error("driver is not installed");
    }
    query() { /* not used */ }
    connect(callback) { callback(null); }
    beginTransaction(callback) { callback(null); }
    rollback() { }
    commit() { }
    end() { }
}

class FailingPool extends ConnectionPool {
    constructor() {
        super();
        this.attempts = 0;
    }
    newConnection(callback) {
        this.attempts++;
        setImmediate(() => callback(new Error("cannot reach the server")));
    }
    query() { }
    connect(callback) { callback(null); }
    beginTransaction(callback) { callback(null); }
    rollback() { }
    commit() { }
    end() { }
}

class WorkingPool extends ConnectionPool {
    constructor() {
        super();
        this.attempts = 0;
    }
    newConnection(callback) {
        this.attempts++;
        setImmediate(() => callback(null, { execSql() { } }));
    }
    query() { }
    connect(callback) { callback(null); }
    beginTransaction(callback) { callback(null); }
    rollback() { }
    commit() { }
    end() { }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function test() {
    // a synchronous throw must not recurse: the stack would overflow before the retry cap
    const throwing = new ThrowingPool();
    let served = null;
    throwing.getConnection((connection) => { served = connection; });
    const failedCheckout = throwing.getConnection();
    await sleep(1200);
    assert.strictEqual(throwing.attempts, 3, `three attempts, not an unbounded loop (got ${throwing.attempts})`);
    assert.ok(served, "the waiting caller is answered instead of hanging");
    assert.strictEqual(await failedCheckout, served, "all checkouts settle on failure");
    assert.strictEqual(served.actual, undefined, "the entry carries no driver connection");
    assert.ok(throwing.lastError, "the reason is kept for the caller");
    assert.match(throwing.lastError.message, /not installed/);

    // an asynchronous failure is bounded the same way
    const failing = new FailingPool();
    let failedEntry = null;
    failing.getConnection((connection) => { failedEntry = connection; });
    await sleep(1500);
    assert.strictEqual(failing.attempts, 3, `three attempts for an async failure (got ${failing.attempts})`);
    assert.ok(failedEntry, "the caller is answered");
    assert.match(failing.lastError.message, /cannot reach/);

    // a working driver still gets a free connection with the driver object on it
    const working = new WorkingPool();
    let entry = null;
    working.getConnection((connection) => { entry = connection; });
    await sleep(300);
    assert.ok(entry && entry.actual, "a healthy pool hands out a connection");
    assert.strictEqual(entry.status, pcStatus.BUSY);
    assert.strictEqual(working.attempts, 1, "one attempt is enough");

    // a handed-out entry stays busy until it is released, and a released one is reused
    assert.strictEqual(entry.status, pcStatus.BUSY, "a served caller holds the entry");
    working.release(entry);
    assert.strictEqual(entry.status, pcStatus.FREE, "release makes it free again");
    let again = null;
    working.getConnection((connection) => { again = connection; });
    assert.strictEqual(again, entry, "the free entry is handed out again");
    assert.strictEqual(working.attempts, 1, "no new driver connection");
    let ready = false;
    const next = working.getConnection().then(connection => { ready = true; return connection; });
    await sleep(5);
    assert.strictEqual(ready, false);
    working.release(again);
    assert.strictEqual(await next, entry);
    working.release(entry);
    await working.getConnection(connection => {
        assert.strictEqual(connection.status, pcStatus.BUSY);
        working.release(connection);
    });
    assert.strictEqual(entry.status, pcStatus.FREE, "a synchronous release stays released");
    const old = await working.getConnection();
    const queued = working.getConnection();
    working.endConnnection(old);
    const replacement = await queued;
    assert.notStrictEqual(replacement, old);
    working.release(old);
    assert.strictEqual(replacement.status, pcStatus.BUSY);

    console.log("connectionPool: bounded retries, no stack overflow, error kept");
}

test().then(() => process.exit(0)).catch((error) => {
    console.error(error);
    process.exit(1);
});
