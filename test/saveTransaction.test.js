const assert = require("node:assert/strict");
const { requireTs } = require("./testSetup");
requireTs("src/service/secretStore.ts");
requireTs("src/model/database/connectionNode.ts");
const { Global } = requireTs("src/common/global.ts");
const { IConnection } = requireTs("src/service/connect/connection.ts");
const { QueryUnit } = requireTs("src/service/queryUnit.ts");
const { QueryPage } = requireTs("src/service/result/query.ts");
const { QueryRunner } = requireTs("src/service/connect/queryRunner.ts");
const { ViewManager } = requireTs("src/common/viewManager.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
Global.context = { extensionPath: __dirname };

const tick = () => new Promise(resolve => setImmediate(resolve));
const deadline = setTimeout(() => { throw Error("save did not settle"); }, 10000);

async function grid(connection) {
  const actions = {};
  const events = [];
  const panel = { title: "items*" };
  const opened = [], closed = [];
  ConnectionManager.getConnection = async (_, options) => {
    assert.ok(options?.sessionId, "saving must not reuse the editor session");
    opened.push(options.sessionId);
    return connection;
  };
  ConnectionManager.removeConnection = id => closed.push(id);
  ViewManager.createWebviewPanel = option => option.eventHandler({
    panel,
    on(name, callback) { actions[name] = callback; return this; },
    emit(name, value) { events.push({ name, value }); },
  });
  await QueryPage.send({ connection: { dbType: "SQLite", getByRegion: () => undefined }, type: "DATA",
    res: { sql: "select * from items", fields: [{ name: "a" }], data: [{ a: 1 }] } });
  actions.init();
  const { resultId } = events.pop().value;
  actions.dataModify({ resultId });
  return { events, panel, opened, closed, save: () => actions.saveModify({ resultId, statements: [{ sql: "UPDATE items SET a=2" }] }) };
}

/** Minimal IConnection double recording the transaction verbs it receives. */
function makeConnection({ failOn } = {}) {
  const calls = [];
  return {
    calls,
    query(sql, values, callback) {
      if (!callback && typeof values === "function") {
        callback = values;
        values = undefined;
      }
      calls.push({ sql, values });
      if (failOn && sql.includes(failOn)) {
        callback(new Error(`constraint violated on ${failOn}`));
        return;
      }
      callback(null, { affectedRows: 1 }, []);
    },
    withTransaction: IConnection.prototype.withTransaction,
    beginTransaction(cb) { calls.push({ verb: "BEGIN" }); cb(null); },
    commit() { calls.push({ verb: "COMMIT" }); },
    rollback() { calls.push({ verb: "ROLLBACK" }); },
  };
}

const verbs = (c) => c.calls.filter((x) => x.verb).map((x) => x.verb);
const statements = (c) => c.calls.filter((x) => x.sql).map((x) => x.sql);

(async () => {

  // 1. A clean batch runs inside one transaction and commits.
  {
    const con = makeConnection();
    await QueryUnit.runStatements(con, [
      { sql: "UPDATE t SET a=? WHERE id=?;", values: ["x", 1] },
      { sql: "UPDATE t SET a=? WHERE id=?;", values: ["y", 2] },
    ]);
    assert.deepStrictEqual(verbs(con), ["BEGIN", "COMMIT"]);
    assert.strictEqual(statements(con).length, 2);
    assert.deepStrictEqual(con.calls.find((c) => c.sql).values, ["x", 1],
      "bind values must reach the driver");
  }

  // 2. A mid-batch failure rolls back and rejects; no partial commit.
  {
    const con = makeConnection({ failOn: "id=?2" });
    await assert.rejects(
      QueryUnit.runStatements(con, [
        { sql: "UPDATE t SET a=? WHERE id=?1;", values: ["x", 1] },
        { sql: "UPDATE t SET a=? WHERE id=?2;", values: ["y", 2] },
        { sql: "UPDATE t SET a=? WHERE id=?3;", values: ["z", 3] },
      ]),
      /constraint violated/
    );
    assert.deepStrictEqual(verbs(con), ["BEGIN", "ROLLBACK"], "a failed batch must roll back");
    assert.strictEqual(statements(con).length, 2, "statements after the failure must not run");
  }

  // 3. A failed BEGIN must abort rather than run the batch unwrapped.
  {
    const calls = [];
    const con = {
      query(sql, values, callback) {
        if (!callback && typeof values === "function") callback = values;
        calls.push(sql);
        callback(null, {}, []);
      },
      withTransaction: IConnection.prototype.withTransaction,
      beginTransaction(cb) { cb(new Error("cannot start transaction")); },
      commit() { calls.push("COMMIT"); },
      rollback() { calls.push("ROLLBACK"); },
    };
    await assert.rejects(
      QueryUnit.runStatements(con, [{ sql: "UPDATE t SET a=1;" }]),
      /cannot start transaction/
    );
    assert.strictEqual(calls.length, 0, "nothing may run when BEGIN fails");
  }

  // 4. Statements without values use the 2-arg query form: passing an empty array
  //    would switch pg to the extended protocol and reject multi-statement text.
  {
    const con = makeConnection();
    await QueryUnit.runStatements(con, [{ sql: "UPDATE t SET a=1;", values: [] }]);
    assert.strictEqual(con.calls.find((c) => c.sql).values, undefined,
      "an empty values array must not be forwarded");
  }

  // 5. runBatch keeps its string-array contract.
  {
    const con = makeConnection();
    await QueryUnit.runBatch(con, ["UPDATE t SET a=1;", "  ", "UPDATE t SET a=2;"]);
    assert.deepStrictEqual(verbs(con), ["BEGIN", "COMMIT"]);
    assert.strictEqual(statements(con).length, 2, "blank entries are skipped");
  }

  // A deferred constraint is checked only when COMMIT answers.
  {
    const con = makeConnection();
    const ack = Promise.withResolvers();
    con.commit = () => ack.promise;
    const { events, panel, save, opened, closed } = await grid(con);
    const result = save();
    await tick();
    assert.equal(opened.length, 1);
    assert.deepEqual(closed, []);
    const eventsBeforeAck = events.map(event => event.name);
    assert.deepEqual(eventsBeforeAck, []);
    ack.reject(Object.assign(Error("deferred foreign key"), { code: "23503" }));
    await result;
    const eventsAfterReject = events.map(event => event.name);
    assert.deepEqual(eventsAfterReject, ["updateFail"]);
    assert.match(events[0].value.message, /deferred foreign key/);
    assert.doesNotMatch(events[0].value.message, /unknown/i);
    assert.equal(panel.title, "items*");
    con.commit = () => {};
    await save();
    assert.equal(events[1].name, "updateSuccess");
    assert.equal(panel.title, "items");
    assert.equal(new Set(opened).size, 2);
    assert.deepEqual(closed, opened);
  }

  // Disconnect after sending COMMIT. Neither a queued save nor unrelated
  // statements may use this physical connection, even if end() would throw.
  {
    const con = makeConnection();
    const ack = Promise.withResolvers();
    con.commit = () => ack.promise;
    let discarded = 0;
    QueryRunner.bindSession(con, { discard: () => discarded++ });
    const { events, panel, save } = await grid(con);
    const result = save();
    await tick();
    const queued = Promise.allSettled([QueryUnit.runBatch(con, ["replay"]), QueryRunner.run(con, "read")]);
    ack.reject(Object.assign(Error("socket closed"), { code: "ECONNRESET" }));
    await result;
    assert.deepEqual((await queued).map(r => r.status), ["rejected", "rejected"]);
    assert.equal(discarded, 1);
    assert.deepEqual(events.map(event => event.name), ["updateFail"]);
    assert.match(events[0].value.message, /unknown.*verify/i);
    assert.equal(panel.title, "items*");
    const replays = statements(con).length - 1;
    assert.equal(replays, 0);
    assert.deepEqual(verbs(con), ["BEGIN"]);
  }

  // A failed rollback must preserve the original cause and invalidate the session.
  {
    const con = makeConnection({ failOn: "broken" });
    const ack = Promise.withResolvers();
    let ended = 0;
    con.rollback = () => ack.promise;
    con.end = () => ended++;
    const failure = assert.rejects(QueryUnit.runBatch(con, ["broken"]), /constraint violated/);
    const read = assert.rejects(QueryRunner.run(con, "outside"));
    await tick();
    assert.deepEqual(statements(con), ["broken"]);
    ack.reject(Error("rollback failed"));
    await Promise.all([failure, read]);
    assert.equal(ended, 1);
  }

  // Exclusive from BEGIN through COMMIT, even with another outstanding query.
  {
    const con = makeConnection();
    const ack = Promise.withResolvers();
    const first = Promise.withResolvers();
    const query = con.query;
    con.query = (sql, cb) => sql === "prior" ? first.promise.then(() => cb(null)) : query(sql, cb);
    con.commit = () => { con.calls.push({ verb: "COMMIT" }); return ack.promise; };
    const prior = QueryRunner.run(con, "prior");
    const save = QueryUnit.runBatch(con, ["one", "two"]);
    const outside = QueryUnit.queryPromise(con, "outside");
    const second = QueryUnit.runBatch(con, ["three"]);
    await tick();
    assert.deepEqual(con.calls, []);
    first.resolve();
    await tick();
    const order = () => con.calls.map(c => c.verb || c.sql);
    assert.deepEqual(order(), ["BEGIN", "one", "two", "COMMIT"]);
    assert.equal(await QueryUnit.runBatch(makeConnection(), ["independent"]), true);
    ack.resolve();
    await Promise.all([prior, save, outside, second]);
    assert.deepEqual(order(), ["BEGIN", "one", "two", "COMMIT", "outside", "BEGIN", "three", "COMMIT"]);
  }
  // Stop on a queued read must not interrupt the transaction in front of it.
  {
    const con = makeConnection();
    const ack = Promise.withResolvers();
    con.rollback = () => ack.promise;
    const save = assert.rejects(QueryUnit.runBatch(Object.assign(con, {
      commit: () => { throw Object.assign(Error("constraint"), { code: "23503" }); },
    }), ["write"]), /constraint/);
    const cancelled = QueryRunner.run(con, "cancel me", { connectionKey: "tab" });
    const read = QueryRunner.run(con, "later");
    await tick();
    assert.equal(QueryRunner.cancel("tab"), true);
    await assert.rejects(cancelled, /Cancelled/);
    assert.deepEqual(statements(con), ["write"]);
    ack.resolve();
    await Promise.all([save, read]);
    assert.deepEqual(statements(con), ["write", "later"]);
  }

  // On an already aborted transaction PostgreSQL may return a ROLLBACK
  // command tag without a driver error. It is not a commit acknowledgement.
  {
    const { PostgreSqlConnection } = requireTs("src/service/connect/postgreSqlConnection.ts");
    class Aborted extends PostgreSqlConnection {
      createClient() {
        return {
          query(sql, callback) {
            callback(null, { command: sql === "COMMIT" ? "ROLLBACK" : sql, fields: [], rowCount: 0 });
          },
        };
      }
    }
    await assert.rejects(QueryUnit.runBatch(new Aborted({}), ["UPDATE"]), /rolled back/);
  }

  // A silent driver must not leave a save pending forever.
  {
    const con = makeConnection();
    const timeout = QueryRunner.timeoutMs;
    QueryRunner.timeoutMs = () => 30;
    con.commit = () => new Promise(() => {});
    con.end = () => { con.dead = true; };
    try {
      await assert.rejects(QueryUnit.runBatch(con, ["write"]), /unknown.*verify/i);
      assert.equal(con.dead, true);
    } finally {
      QueryRunner.timeoutMs = timeout;
    }
  }
  clearTimeout(deadline);
  console.log("saveTransaction: all assertions passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
