const assert = require("node:assert/strict");
const { requireTs, vscodeStub } = require("./testSetup");
requireTs("src/service/secretStore.ts");
const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
const { Global } = requireTs("src/common/global.ts");
const { ConnectionManager: pool } = requireTs("src/service/connectionManager.ts");
const { QueryUnit } = requireTs("src/service/queryUnit.ts");
const { QueryPage } = requireTs("src/service/result/query.ts");
const { QueryRunner } = requireTs("src/service/connect/queryRunner.ts");
const { sessionKey } = requireTs("src/service/sessionKey.ts");
const tick = () => new Promise(resolve => setImmediate(resolve));
const messages = [];
QueryPage.send = async message => { messages.push(message); };

const { queryCommands } = requireTs("src/commands/query.ts");
const { SQLParser } = requireTs("src/provider/parser/sqlParser.ts");
const commands = queryCommands();

function editor(source, at = 0, selection) {
    const document = {
        getText: range => range ? selection : source,
        offsetAt: position => position.offset,
        positionAt(offset) {
            const lines = source.slice(0, offset).split("\n");
            return new vscodeStub.Position(lines.length - 1, lines.at(-1).length);
        },
    };
    vscodeStub.window.activeTextEditor = { document, selection: { isEmpty: !selection, active: { offset: at } } };
}

async function sqlite(node, session) {
    pool.activeNode = node;
    const literal = "first\n-- part of the data\nlast";
    const sql = "select '" + literal + "' as value, 'DELIMITER $$' as marker";
    const direct = await QueryUnit.queryPromise(session, sql);
    assert.equal(direct.rows[0].value, literal);
    const script = "select 0;\n-- actual comment\n" + sql + "; select 9;";
    editor(script, script.indexOf("part"));
    await commands["dbclient.runQuery"]();
    assert.equal(messages.length, 2);
    const result = messages.at(-1).res.data[0].value;
    assert.equal(result, "first\n-- part of the data\nlast");
    assert.deepEqual(messages.at(-1).res.data, direct.rows);

    editor(script, 0, "select 9");
    await commands["dbclient.runQuery"]();
    assert.equal(messages.at(-1).res.sql, "select 9");
    editor("create table t(x); insert into t values(1); insert into t values(2);", 0, "select 9");
    await commands["dbclient.runAllQuery"]();
    const read = async () => (await QueryUnit.queryPromise(session, "select x from t order by x")).rows.map(row => row.x);
    assert.deepEqual(await read(), [1, 2]);

    // A failed user transaction is left for the user to inspect and resolve.
    const transaction = "BEGIN; insert into t values(3); insert into missing values(4); COMMIT;";
    const options = { viewMode: "workspace", viewId: "workspace", split: false };
    messages.length = 0;
    await QueryUnit.runQuery(transaction, node, options);
    assert.deepEqual(messages.map(m => m.type), ["RUN", "ERROR"]);
    assert.equal(messages[0].res.sql, transaction);
    assert.match(messages[1].res.sql, /missing/);
    assert.ok(messages.every(m => m.queryOption.viewId === "workspace"));
    assert.deepEqual(await read(), [1, 2, 3]);
    await QueryUnit.runQuery("ROLLBACK; select * from t order by x", node, options);
    assert.equal(messages.at(-1).res.sql, "select * from t order by x");
    assert.deepEqual(messages.at(-1).res.data, [{ x: 1 }, { x: 2 }]);
    assert.deepEqual(await read(), [1, 2]);
}

async function scripts() {
    const node = new ConnectionNode("script", { dbType: "PostgreSQL" });
    const attempted = [];
    const replies = [];
    let inFlight = 0;
    let maxInFlight = 0;
    let opens = 0;
    const session = {
        query(sql, done) {
            attempted.push(Number(sql.at(-1)));
            maxInFlight = Math.max(maxInFlight, ++inFlight);
            replies.push(error => { inFlight--; done(error, [], [{ name: "x" }]); });
        },
        end() { this.closed = true; },
    };
    pool.getConnection = async () => { opens++; return session; };
    messages.length = 0;
    let finished = false;
    const running = QueryUnit.runQuery("select 1; select 2; select 3", node).then(() => { finished = true; });
    await tick();
    assert.deepEqual(attempted, [1]);
    assert.equal(finished, false);
    const outsider = QueryRunner.run(session, "select 4");
    replies.shift()();
    await tick();
    assert.deepEqual(attempted, [1, 2]);
    assert.equal(finished, false);
    replies.shift()(Error("rejected"));
    await running;
    assert.equal(opens, 1);
    assert.equal(maxInFlight, 1);
    assert.deepEqual(attempted, [1, 2, 4]);
    assert.deepEqual(messages.map(m => m.type), ["RUN", "DATA", "RUN", "ERROR"]);
    assert.equal(messages[0].queryOption.viewId, "Query");
    assert.notEqual(messages[2].queryOption.viewId, "Query");
    assert.match(messages.at(-1).res.message, /rejected/);
    replies.shift()();
    await outsider;

    attempted.length = 0;
    const blocked = QueryRunner.exclusive(session, async run => run("select 0"));
    const queued = QueryUnit.runQuery("select 1; select 2", node);
    await tick();
    assert.ok(QueryRunner.cancel(sessionKey(node)));
    await queued;
    assert.ok(!session.closed);
    replies.shift()();
    await blocked;
    await tick();
    assert.deepEqual(attempted, [0]);

    attempted.length = 0;
    const cancelled = QueryUnit.runQuery("select 1; select 2; select 3", node);
    await tick();
    replies.shift()();
    await tick();
    assert.ok(QueryRunner.cancel(sessionKey(node)));
    await cancelled;
    assert.ok(session.closed);
    replies.shift()();
    await tick();
    assert.deepEqual(attempted, [1, 2]);
    assert.match(messages.at(-1).res.message, /Cancelled/);

    const seen = [];
    const socket = { query(sql, done) { seen.push(sql); done(null, []); } };
    const connecting = Promise.withResolvers();
    pool.getConnection = () => connecting.promise;
    const pending = QueryUnit.runQuery("BEGIN; select 2", node);
    assert.ok(QueryRunner.cancel(sessionKey(node)));
    await pending;
    connecting.resolve(socket);
    await tick();
    assert.deepEqual(seen, []);

    pool.getConnection = async () => socket;
    const pg = "do $tag$ begin\n-- DELIMITER //\n perform 'one; two'; end; $tag$";
    editor("select 0; " + pg + "; select 3;", 32);
    await QueryUnit.runQuery(null, node);
    assert.deepEqual(seen, [pg]);
    seen.length = 0;
    const mysql = new ConnectionNode("routine", { dbType: "MySQL" });
    const routine = "create procedure p() begin select 'DELIMITER $$'; select 2; end";
    const source = "delimiter //\n" + routine + "//\ndelimiter ;\ncall p();";
    editor(source, 2);
    await QueryUnit.runQuery(null, mysql);
    assert.deepEqual(seen, [], "the cursor on DELIMITER must not run the next statement");
    assert.equal(messages.at(-1).type, "MESSAGE");
    editor(source, source.indexOf("delimiter ;"));
    await QueryUnit.runQuery(null, mysql);
    assert.deepEqual(seen, []);
    editor(source, source.indexOf("select 2"));
    pool.activeNode = mysql;
    const blocks = SQLParser.parseBlocks(vscodeStub.window.activeTextEditor.document);
    assert.deepEqual(blocks.map(block => block.sql), [routine, "call p()"]);
    await commands["dbclient.codeLens.run"](blocks[0].sql);
    assert.deepEqual(seen, [routine]);
    seen.length = 0;
    await QueryUnit.runQuery(null, mysql);
    assert.deepEqual(seen, [routine]);
    seen.length = 0;
    await QueryUnit.runQuery(source, mysql);
    assert.deepEqual(seen, [routine, "call p()"]);
    seen.length = 0;
    await QueryUnit.runQuery("delimiter //", mysql);
    await QueryUnit.runQuery("select '//'; // select 2//", mysql);
    assert.deepEqual(seen, ["select '//';", "select 2"]);
    seen.length = 0;
    await QueryUnit.runQuery("select 1; select 2", new ConnectionNode("sibling", { dbType: "MySQL" }));
    assert.deepEqual(seen, ["select 1", "select 2"]);
    await QueryUnit.runQuery("delimiter ;", mysql);

    for (const prefix of ["  ", "-- comment\r\n\t  "]) {
        const script = prefix + "DELIMITER //  -- comment\r\nDELETE FROM t//";
        for (const cursor of new Set([0, prefix.lastIndexOf("\n") + 1, script.indexOf("\r\nDELETE")])) {
            seen.length = 0;
            editor(script, cursor);
            await commands["dbclient.runQuery"]();
            assert.deepEqual(seen, [], "an indented directive must not run the following DELETE");
            assert.equal(messages.at(-1).type, "MESSAGE");
            await QueryUnit.runQuery("select 1//select 2//", mysql);
            assert.deepEqual(seen, ["select 1", "select 2"]);
            await QueryUnit.runQuery("DELIMITER ;", mysql);
        }
    }

    for (const cancel of [false, true]) {
        const pending = Promise.withResolvers();
        pool.getConnection = async () => ({ query(_sql, done) { pending.resolve(done); }, end() {} });
        editor("SELECT * FROM missing;\r\n  DELIMITER //", 0);
        const running = commands["dbclient.runAllQuery"]();
        const reply = await pending.promise;
        if (cancel) assert.ok(QueryRunner.cancel(sessionKey(mysql)));
        else reply(Error("missing"));
        await running;
        if (cancel) reply(null, []);
        seen.length = 0;
        pool.getConnection = async () => socket;
        editor("SELECT 1; DELETE FROM t;", 0);
        await commands["dbclient.runQuery"]();
        assert.deepEqual(seen, ["SELECT 1"], "an unreached delimiter must not alter the next editor selection");
    }

    // The first change is reached before the failure. The reset is not.
    pool.getConnection = async () => ({ query(_sql, done) { done(Error("missing")); } });
    await QueryUnit.runQuery("DELIMITER //\nSELECT * FROM missing//\nDELIMITER ;", mysql);
    pool.getConnection = async () => socket;
    seen.length = 0;
    await QueryUnit.runQuery("select 1//select 2//", mysql);
    assert.deepEqual(seen, ["select 1", "select 2"]);
    await QueryUnit.runQuery("select 3//\r\nDELIMITER ;", mysql);
    editor("SELECT 1; DELETE FROM t;", 0);
    await commands["dbclient.runQuery"]();
    assert.deepEqual(seen, ["select 1", "select 2", "select 3", "SELECT 1"]);

    let connects = 0;
    pool.getConnection = async () => {
        connects++;
        return { query(sql, done) { seen.push(sql); done(Error("connection lost")); }, end() {} };
    };
    seen.length = 0;
    await QueryUnit.runQuery("BEGIN; insert into t values(1); COMMIT", node);
    assert.equal(connects, 1);
    assert.deepEqual(seen, ["BEGIN"]);
    assert.equal(messages.at(-1).type, "ERROR");
}

async function main() {
    const memento = { get: (_, fallback) => fallback, async update() {} };
    Global.context = { globalState: memento, workspaceState: memento, extensionPath: __dirname };
    requireTs("src/service/common/databaseCache.ts").DatabaseCache.initCache();
    const node = new ConnectionNode("literal", { dbType: "SQLite", dbPath: ":memory:" });
    const session = await pool.getConnection(node);
    try {
        await sqlite(node, session);
    } finally {
        pool.removeConnection(node.getConnectId());
    }
    await scripts();
    console.log("queryExecution: editor text, selection, Run All, transactions, order, cancellation and session loss");
}

const watchdog = setTimeout(() => { throw Error("queryExecution never settled"); }, 10000);
main().catch(error => {
    console.error(error);
    process.exitCode = 1;
}).finally(() => clearTimeout(watchdog));
