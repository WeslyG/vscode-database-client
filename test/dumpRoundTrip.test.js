const assert = require("node:assert/strict");
const { test } = require("node:test");
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { requireTs, vscodeStub } = require("./testSetup");
require("command-exists").sync = command => command === "mysqldump";
requireTs("src/provider/treeDataProvider.ts");
const { MysqlDumpService } = requireTs("src/service/dump/mysqlDumpService.ts");
const { Console } = requireTs("src/common/Console.ts");
const { Progress } = requireTs("src/common/progress.ts");
const { TempFiles } = requireTs("src/common/tempFiles.ts");
const { SqliteConnection } = requireTs("src/service/connect/sqliteConnection.ts");
const { IConnection } = requireTs("src/service/connect/connection.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const { SqliTeDialect } = requireTs("src/service/dialect/sqliteDialect.ts");
const { getDataDump } = requireTs("src/service/dump/mysql/getDataDump.ts");
const dump = requireTs("src/service/dump/mysql/main.ts").default;
const { Global } = requireTs("src/common/global.ts");
Global.context = { extensionPath: __dirname };
const { NodeUtil } = requireTs("src/model/nodeUtil.ts");
const sentinel = Buffer.from("previous backup\0\xff");
const dataOptions = { where: {}, lockTables: false, maxRowsPerInsertStatement: 1 };

function fixture(t, existing = true) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbclient-dump-"));
    const file = path.join(dir, "backup.sql");
    if (existing) fs.writeFileSync(file, sentinel);
    const dbPath = path.join(dir, "source.db");
    const source = new DatabaseSync(dbPath);
    const target = new DatabaseSync(":memory:");
    const node = NodeUtil.of({ key: "dump", dbType: "SQLite", dbPath, schema: "main", dialect: new SqliTeDialect() });
    const connection = new SqliteConnection(node);
    const sessions = new Set();
    t.mock.method(ConnectionManager, "getConnection", async (_, { sessionId }) => {
        sessions.add(sessionId);
        return connection;
    });
    const removed = [];
    t.mock.method(ConnectionManager, "removeConnection", id => { removed.push(id); connection.end(); });
    t.after(() => {
        connection.end();
        source.close();
        target.close();
        fs.rmSync(dir, { recursive: true, force: true });
    });
    const run = (options = {}) => dump({
        dumpToFile: file,
        dump: { tables: ["sample"], viewList: [], triggerList: [], procedureList: [], functionList: [],
            withDatabase: true, data: dataOptions, ...options },
    }, node);
    function checkCleanup() {
        assert.equal(sessions.size, 1);
        assert.ok([...sessions][0]);
        assert.deepEqual(removed, [...sessions]);
        assert.equal(connection.dumpMode, false);
        assert.deepEqual(fs.readdirSync(dir).sort(), existing ? ["backup.sql", "source.db"] : ["source.db"]);
    }
    return { file, source, target, node, connection, run, checkCleanup };
}

// Let SQLite reject or the child signal failure before the real file can open.
// Also defer close so waiting only for open (or finish) isn't sufficient.
function delayedWriter(t, configure = () => {}) {
    const create = fs.createWriteStream;
    const events = [];
    const closed = Promise.withResolvers();
    t.mock.method(fs, "createWriteStream", (temporary, options) => {
        const stream = create(temporary, { ...options, fs: {
            open: (...args) => setImmediate(() => fs.open(...args)),
            close: (...args) => setImmediate(() => fs.close(...args)),
            write: fs.write, writev: fs.writev,
        } });
        stream.once("open", () => events.push("open"));
        stream.once("close", () => {
            events.push(fs.existsSync(temporary) ? "close" : "temporary already removed");
            closed.resolve();
        });
        configure(stream);
        return stream;
    });
    return async () => {
        events.push("settled");
        await closed.promise;
        assert.deepEqual(events, ["open", "close", "settled"]);
    };
}

for (const existing of [true, false]) {
    test("Failed SELECT waits for a delayed writer with " + (existing ? "a previous backup" : "no backup"),
        { timeout: 5000 }, async t => {
            const { source, run, file, checkCleanup } = fixture(t, existing);
            source.exec("CREATE TABLE sample(n)");
            const checkWriter = delayedWriter(t);
            await assert.rejects(run({ data: { where: { sample: "absent = 1" } } }), /absent/);
            await checkWriter();
            if (existing) assert.deepEqual(fs.readFileSync(file), sentinel);
            checkCleanup();
        });
}

test("An exclusive open collision leaves the other file intact", async t => {
    const { run, file } = fixture(t);
    const open = fs.openSync;
    let other;
    t.mock.method(fs, "openSync", (name, flags, mode) => {
        if (flags === "wx") {
            other = name;
            fs.writeFileSync(name, "other dump");
        }
        return open(name, flags, mode);
    });
    await assert.rejects(run(), { code: "EEXIST" });
    assert.equal(fs.readFileSync(other, "utf8"), "other dump");
    assert.deepEqual(fs.readFileSync(file), sentinel);
});

test("A cleanup error does not replace the original rename error", async t => {
    const { run, file, source } = fixture(t);
    source.exec("CREATE TABLE sample(n)");
    const log = t.mock.method(Console, "error", () => {});
    const failure = Error("rename failed");
    t.mock.method(fs, "renameSync", () => { throw failure; });
    const remove = fs.rmSync;
    t.mock.method(fs, "rmSync", (name, config) => {
        if (name.endsWith(".tmp")) throw Error("cleanup failed for private-path");
        return remove(name, config);
    });
    await assert.rejects(run({ data: false }), error => error === failure);
    assert.doesNotMatch(log.mock.calls.map(call => call.arguments).join(), /private-path/);
    assert.deepEqual(fs.readFileSync(file), sentinel);
});

for (const invalid of [true, false]) {
    test("UNLOCK failure " + (invalid ? "preserves a SELECT error" : "prevents publication"), async t => {
        const { source, connection, run, file, checkCleanup } = fixture(t);
        const log = t.mock.method(Console, "error", () => {});
        source.exec("CREATE TABLE sample(n)");
        const query = connection.query.bind(connection);
        const locks = [];
        t.mock.method(connection, "query", (sql, ...args) => {
            if (sql === "FLUSH TABLES WITH READ LOCK" || sql === "UNLOCK TABLES") {
                locks.push(sql);
                return args[0](sql === "UNLOCK TABLES" ? Error("unlock failed for private-user") : null, []);
            }
            return query(sql, ...args);
        });
        const where = invalid ? { sample: "absent = 1" } : {};
        await assert.rejects(run({ data: { lockTables: true, where } }), invalid ? /absent/ : /unlock failed/);
        assert.deepEqual(locks, ["FLUSH TABLES WITH READ LOCK", "UNLOCK TABLES"]);
        assert.doesNotMatch(log.mock.calls.map(call => call.arguments).join(), /private-user/);
        assert.deepEqual(fs.readFileSync(file), sentinel);
        checkCleanup();
    });
}

test("C05 SQLite data preserves zero, empty text and NULL", { timeout: 5000 }, async t => {
    const { source, target, file } = fixture(t);
    const schema = "CREATE TABLE sample(id integer, n integer, s text, z text)";
    source.exec(schema + "; INSERT INTO sample VALUES(1,0,'',NULL)");
    fs.writeFileSync(file, "");
    await getDataDump({}, "local", dataOptions, ["sample"], file);
    target.exec(schema + ";" + fs.readFileSync(file, "utf8"));
    assert.deepEqual(target.prepare("SELECT * FROM sample").get(), source.prepare("SELECT * FROM sample").get());
    assert.deepEqual(IConnection.prototype.convertToDump({ n: 0, f: false, s: "", z: null }),
        { n: "0", f: "false", s: "''", z: "NULL" });
});

test("C06 SQLite ends empty and populated row streams exactly once", async t => {
    const { source, connection } = fixture(t);
    source.exec("CREATE TABLE sample(n); INSERT INTO sample VALUES(1),(2)");
    for (const limit of [0, 2]) {
        const events = [];
        const query = connection.query("SELECT * FROM sample LIMIT " + limit);
        for (const name of ["result", "end", "error"]) query.on(name, () => events.push(name));
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(events, [...Array(limit).fill("result"), "end"]);
    }
});

test("SQLite restores stored and virtual generated columns from writable inputs", async t => {
    const { source, target, file, run, checkCleanup } = fixture(t);
    source.exec(`
        CREATE TABLE sample("in""put", square AS ("in""put" * "in""put") STORED,
            "order" TEXT, upper_text AS (upper("order")) VIRTUAL);
        INSERT INTO sample("in""put", "order") VALUES(3,'abc'),(-2,'def');
    `);
    await run();
    checkCleanup();
    target.exec(fs.readFileSync(file, "utf8"));
    const rows = db => db.prepare("SELECT * FROM sample ORDER BY rowid").all();
    assert.deepEqual(rows(target), rows(source));
    target.exec(`UPDATE sample SET "in""put"=7, "order"='ghi' WHERE rowid=1`);
    const updated = rows(target)[0];
    assert.equal(updated.square, 49);
    assert.equal(updated.upper_text, "GHI");
});

test("In-process MySQL dump quotes raw schema, table and column names", async t => {
    const { node, source, target, file, run, checkCleanup, connection } = fixture(t);
    const { MysqlDialect } = requireTs("src/service/dialect/mysqlDialect.ts");
    Object.assign(node, { dbType: "MySQL", schema: "db`one", dialect: new MysqlDialect() });
    // Exercise the in-process builder with the common subset of MySQL and
    // SQLite syntax. The source query must also work with a quoted table.
    const ddl = "CREATE TABLE `group``a`(`order` INTEGER, `a``b` TEXT)";
    source.exec(ddl + "; INSERT INTO `group``a` VALUES(0,'value')");
    const queries = [];
    const query = connection.query.bind(connection);
    t.mock.method(connection, "query", (sql, ...args) => {
        queries.push(sql);
        if (sql.startsWith("SHOW CREATE")) return args[0](null, [{ "Create Table": ddl }]);
        if (sql.startsWith("SHOW COLUMNS")) return args[0](null, [
            { Field: "order", Extra: "DEFAULT_GENERATED" }, { Field: "generated", Extra: "VIRTUAL GENERATED" },
            { Field: "a`b", Extra: "INVISIBLE" }, { Field: "stored", Extra: "STORED GENERATED INVISIBLE" },
        ]);
        return query(sql, ...args);
    });
    await run({ tables: ["group`a"] });
    checkCleanup();
    assert.deepEqual(queries, ["SHOW CREATE TABLE `db``one`.`group``a`;", "SHOW COLUMNS FROM `group``a`", "SELECT `order`,`a``b` FROM `group``a`"]);
    const sql = fs.readFileSync(file, "utf8");
    assert.match(sql, /SET NAMES utf8mb4 /);
    assert.ok(sql.includes("IF NOT EXISTS*/ `db``one` "));
    assert.ok(sql.includes("USE `db``one`;"));
    assert.ok(sql.includes("DROP TABLE IF EXISTS `group``a`;"));
    assert.ok(sql.includes("INSERT INTO `group``a`(`order`,`a``b`)"));
    target.exec(sql.slice(sql.indexOf("DROP TABLE")));
    const rows = db => db.prepare("SELECT * FROM `group``a`").all();
    assert.deepEqual(rows(target), rows(source));
});

test("A complete SQLite dump restores schema, rows and storage classes", { timeout: 5000 }, async t => {
    const { source, target, run, file, checkCleanup, connection } = fixture(t);
    source.exec(`
        CREATE TABLE sample(id INTEGER PRIMARY KEY, n, flag, s, z, bytes, "order", big);
        CREATE TABLE "empty's table"(n);
        CREATE VIEW v AS SELECT * FROM sample;
        CREATE TRIGGER touch AFTER DELETE ON sample BEGIN INSERT INTO "empty's table" VALUES(old.id); END;
        INSERT INTO sample VALUES(1,0,false,'',NULL,X'00ff275c',1.0,9223372036854775807);
        INSERT INTO sample VALUES(2,-1,true,'a''b\\c','NULL',X'',0.25,-9223372036854775808);
        INSERT INTO sample VALUES(3,NULL,NULL,CAST(X'610062' AS TEXT),'',NULL,1,42);
    `);
    const ends = [];
    const query = connection.query.bind(connection);
    t.mock.method(connection, "query", (...args) => {
        const emitter = query(...args);
        emitter.on("end", () => ends.push(args[0]));
        return emitter;
    });
    await run({ tables: ["sample", "empty's table"], viewList: ["v"], triggerList: ["touch"] });
    assert.equal(ends.length, 2, "one end per SELECT including the empty one");
    checkCleanup();
    target.exec(fs.readFileSync(file, "utf8"));
    function rows(db) {
        const statement = db.prepare(`SELECT *, typeof(n), typeof(flag), typeof(s), typeof(z),
            typeof(bytes), typeof("order"), typeof(big) FROM v ORDER BY id`);
        statement.setReadBigInts(true);
        return statement.all();
    }
    assert.deepEqual(rows(target), rows(source));
    const empty = () => target.prepare(`SELECT n FROM "empty's table"`).all();
    assert.deepEqual(empty(), []);
    target.exec("DELETE FROM sample WHERE id=2");
    assert.equal(empty()[0].n, 2);
});

for (const failure of ["SELECT", "metadata", "disk full", "rename"]) {
    test("Keep the previous backup on failure during " + failure, { timeout: 5000 }, async t => {
        const { source, run, file, checkCleanup } = fixture(t);
        source.exec("CREATE TABLE sample(n); INSERT INTO sample VALUES(1)");
        const options = {};
        if (failure === "SELECT") options.data = { where: { sample: "absent = 1" } };
        if (failure === "metadata") options.viewList = ["missing_view"];
        if (failure === "disk full") {
            const create = fs.createWriteStream;
            t.mock.method(fs, "createWriteStream", (temporary, config) => {
                const stream = create(temporary, config);
                stream._write = (_data, _encoding, done) => setImmediate(() => done(Error("ENOSPC")));
                return stream;
            });
        }
        if (failure === "rename") t.mock.method(fs, "renameSync", (temporary, destination) => {
            assert.equal(path.dirname(temporary), path.dirname(file));
            assert.equal(destination, file);
            assert.match(fs.readFileSync(temporary, "utf8"), /INSERT INTO/);
            throw Error("EPERM");
        });
        await assert.rejects(run(options), /absent|definition|ENOSPC|EPERM/);
        assert.deepEqual(fs.readFileSync(file), sentinel);
        checkCleanup();
    });
}

test("An output error interrupts a pending SELECT", { timeout: 5000 }, async t => {
    const { source, run, file, checkCleanup, connection } = fixture(t);
    source.exec("CREATE TABLE sample(n)");
    const query = new EventEmitter();
    t.mock.method(connection, "streamQuery", () => query);
    const create = fs.createWriteStream;
    t.mock.method(fs, "createWriteStream", (temporary, config) => {
        const stream = create(temporary, config);
        stream.once("open", () => stream.destroy(Error("ENOSPC")));
        return stream;
    });
    await assert.rejects(run({ schema: false }), /ENOSPC/);
    query.emit("error", Error("late driver error"));
    assert.deepEqual(fs.readFileSync(file), sentinel);
    checkCleanup();
});

for (const scenario of ["ok", "exit error", "stdout error", "stderr error", "disk full", "cancel", "cancel after stdout", "cancel during drain"]) {
    test("External dump - " + scenario, { timeout: 5000 }, async t => {
        const { file } = fixture(t);
        const config = file + ".cnf";
        t.mock.method(TempFiles, "write", () => { fs.writeFileSync(config, "test"); return config; });
        const service = new MysqlDumpService();
        service.triggerSave = async () => ({ fsPath: file });
        const success = t.mock.method(vscodeStub.window, "showInformationMessage", async () => {});
        const report = t.mock.method(Console, "reportError", () => {});
        let cancel;
        t.mock.method(Progress, "run", (_title, run, options) => {
            cancel = options.onCancel;
            return run();
        });
        const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
        function close(code) {
            child.exitCode = code;
            child.stderr.end();
            child.emit("close", code);
        }
        child.kill = signal => {
            assert.equal(signal, "SIGTERM");
            child.killed = true;
            child.stdout.end();
            close(null);
        };
        t.mock.method(require("child_process"), "spawn", () => {
            setImmediate(() => {
                child.stdout.write("data");
                if (scenario === "stderr error") return child.stderr.destroy(Error("broken pipe"));
                if (scenario === "stdout error") return child.stdout.destroy(Error("broken pipe"));
                if (scenario === "cancel") return cancel();
                if (scenario === "disk full") return;
                child.stdout.end();
                if (scenario === "cancel after stdout") return setImmediate(cancel);
                close(scenario === "exit error" ? 1 : 0);
            });
            return child;
        });
        const checkWriter = delayedWriter(t, stream => {
            if (scenario === "disk full") stream._write = (_data, _enc, done) => done(Error("ENOSPC"));
            if (scenario === "cancel during drain") stream._final = done => {
                assert.equal(child.exitCode, 0);
                cancel();
                setImmediate(done);
            };
        });
        await service.dump({ key: "local", dbType: "MySQL", schema: "example", host: "localhost", port: 3306 }, true);
        await checkWriter();
        const ok = scenario === "ok";
        assert.equal(success.mock.callCount(), Number(ok));
        assert.equal(report.mock.callCount(), Number(!ok && !scenario.startsWith("cancel")));
        if (scenario === "stderr error" || scenario === "stdout error") {
            assert.match(report.mock.calls[0].arguments[0].message, /broken pipe/);
        }
        assert.deepEqual(fs.readFileSync(file), ok ? Buffer.from("data") : sentinel);
        assert.equal(fs.existsSync(config), false);
        assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ["backup.sql", "source.db"]);
        if (child.exitCode == null) assert.ok(child.killed);
    });
}

test("MySQL dump keeps every bit including leading zero bytes", () => {
    const { dumpTypeCast } = requireTs("src/service/connect/convert/mysqlTypeCast.ts");
    for (const hex of ["0001", "abff", "ff00000000000001"]) {
        assert.equal(dumpTypeCast({ type: "BIT", buffer: () => Buffer.from(hex, "hex") }), "X'" + hex + "'");
    }
});

for (const kind of ["Procedure", "Function"]) {
    test("MySQL " + kind + " alone is a valid selection unless explicitly disabled", async t => {
        const { file, node, run } = fixture(t);
        const option = kind.toLowerCase();
        const selected = { tables: [], [option + "List"]: ["routine"] };
        node.dbType = "MySQL";
        node.dialect = { ["show" + kind + "Source"]: () => "show routine" };
        const create = "CREATE " + kind.toUpperCase() + " routine() " +
            (kind === "Function" ? "RETURNS INT DETERMINISTIC RETURN 1" : "SELECT 1");
        node.execute = async () => [{ [kind]: "routine", ["Create " + kind]: create }];
        await assert.rejects(run({ ...selected, [option]: false }));
        assert.deepEqual(fs.readFileSync(file), sentinel);
        await run(selected);
        assert.ok(fs.readFileSync(file, "utf8").includes(create));
    });
}

test("An empty selection cannot replace an existing backup", async t => {
    const { file, run } = fixture(t);
    await assert.rejects(run({ tables: [] }));
    assert.deepEqual(fs.readFileSync(file), sentinel);
});

test("Filter and info rows cannot enter the dump picker or trigger a save", async t => {
    const { node } = fixture(t);
    const { TableGroup } = requireTs("src/model/main/tableGroup.ts");
    const { DumpService } = requireTs("src/service/dump/dumpService.ts");
    const { ModelType } = requireTs("src/common/constants.ts");
    Global.context.globalState = { get: (_, fallback) => fallback };
    requireTs("src/service/common/databaseCache.ts").DatabaseCache.initCache();
    const service = new DumpService();
    t.mock.method(Global, "getConfig", () => false);
    t.mock.method(TableGroup.prototype, "getChildren", async () => [
        { label: "sample", contextValue: ModelType.TABLE }, { label: "filter" }, { label: "info", contextValue: ModelType.INFO },
    ]);
    const dialog = t.mock.method(service, "triggerSave", async () => {});
    let labels;
    vscodeStub.window.showQuickPick = async items => {
        labels = items.map(item => item.label);
        return [{ label: "filter" }];
    };
    await service.dump(node, true);
    assert.deepEqual(labels, ["sample"]);
    assert.equal(dialog.mock.callCount(), 0);
});

test("MySQL TLS dumps use the configured driver even when mysqldump is installed", async t => {
    const { DumpService } = requireTs("src/service/dump/dumpService.ts");
    const builtin = t.mock.method(DumpService.prototype, "dump", async () => {});
    const service = new MysqlDumpService();
    service.triggerSave = async () => assert.fail("external client would bypass the TLS policy");
    const node = { useSSL: true, caPath: "ca", clientCertPath: "cert", clientKeyPath: "key" };
    await service.dump(node, true);
    assert.deepEqual(builtin.mock.calls[0].arguments, [node, true]);
});
