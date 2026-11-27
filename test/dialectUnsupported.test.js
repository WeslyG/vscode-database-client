// "Method not implemented." told the user nothing: not which database refused, not what was
// asked for, not what to do instead. Every dialect stub now names both, so this file pins the
// shape of the message and the fact that a refusal is still an error rather than a null
// statement that the caller would happily execute.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { MongoDialect } = requireTs("src/service/dialect/mongoDialect.ts");
const { SqliTeDialect } = requireTs("src/service/dialect/sqliteDialect.ts");
const { MssqlPageService } = requireTs("src/service/page/mssqlPageService.ts");

function messageOf(fn) {
    try {
        fn();
    } catch (error) {
        return error.message;
    }
    return null;
}

async function test() {
    const mongo = new MongoDialect();
    const mongoMessage = messageOf(() => mongo.showSchemas());
    assert.ok(mongoMessage, "an unsupported operation throws");
    assert.match(mongoMessage, /^MongoDB does not support /);
    assert.match(mongoMessage, /listing schemas/);

    const sqlite = new SqliTeDialect();
    // triggers are supported by SQLite and implemented; stored procedures are not
    const sqliteMessage = messageOf(() => sqlite.showProcedures("main"));
    assert.ok(sqliteMessage);
    assert.match(sqliteMessage, /^SQLite does not support /);

    // the phrase is a sentence, not the method name
    for (const dialect of [mongo, sqlite]) {
        for (const method of ["showProcedures", "showUsers", "createUser"]) {
            const message = messageOf(() => dialect[method]());
            if (!message) continue;
            assert.doesNotMatch(message, /\(\)|Sql\b|Template\b/, `${method}: ${message}`);
        }
    }

    // MSSQL pages with OFFSET/FETCH, which SQL Server rejects without an ORDER BY
    const page = new MssqlPageService();
    assert.strictEqual(
        page.build("SELECT * FROM t", 2, 10),
        "SELECT * FROM t ORDER BY 1 OFFSET 10 ROWS FETCH NEXT 10 ROWS ONLY"
    );
    assert.strictEqual(
        page.build("SELECT * FROM t ORDER BY id", 3, 5),
        "SELECT * FROM t ORDER BY id OFFSET 10 ROWS FETCH NEXT 5 ROWS ONLY"
    );
    assert.strictEqual(
        page.build("SELECT * FROM t ORDER BY id OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY", 2, 5),
        "SELECT * FROM t ORDER BY id OFFSET 5 ROWS FETCH NEXT 5 ROWS ONLY"
    );

    console.log("dialectUnsupported: refusals name the database, MSSQL pages with OFFSET/FETCH");
}

test().then(
    () => process.exit(0),
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
