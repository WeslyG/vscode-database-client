const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { requireTs } = require("./testSetup");

const { DuckDBConnection } = requireTs("src/service/connect/duckdbConnection.ts");
assert.ok(!Object.keys(require.cache).some(name => name.includes("@duckdb")), "the native driver loads on connect");

const connect = db => new Promise((resolve, reject) => db.connect(error => error ? reject(error) : resolve()));
const query = (db, sql, values) => new Promise((resolve, reject) => {
    db.query(sql, values, (error, rows) => error ? reject(error) : resolve(rows));
});

async function verifyEmptyGrid(db, QueryPage) {
    const { QueryUnit } = requireTs("src/service/queryUnit.ts");
    const { mount } = require("./vueMount");
    const bridge = { on() { return this; }, emit() {} };
    const { app, vm } = mount("src/vue/queryWorkspace/App.vue", {}, {
        imports: { getVscodeEvent: () => bridge },
        stubComponents: ["vxe-column"],
        globals: { $t: key => key },
    });
    async function display(sql) {
        const reply = QueryUnit.result(sql, await QueryUnit.queryPromise(db, sql), 0);
        await QueryPage.adaptData({ ...reply, connection: { dbType: "DuckDB" } });
        vm.handleMessage({ data: { type: reply.type, content: reply.res } });
    }
    try {
        await display("update items set title = title returning id");
        assert.deepEqual(vm.result.data, [{ id: 1 }]);
        await display("update items set title = title where id = 99 returning id as empty_field, id as empty_field");
        assert.deepEqual(vm.result.data, []);
        assert.deepEqual(vm.result.fields.map(field => field.name), ["empty_field", "empty_field:1"]);
        assert.equal(vm.result.snapshot, true);
        assert.equal(vm.page.total, 0);
        const ddl = "create temporary table scratch(i int)";
        assert.equal(QueryUnit.result(ddl, await QueryUnit.queryPromise(db, ddl), 0).type, "MESSAGE_BLOCK");
    } finally {
        app.unmount();
    }
}

async function main() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbclient-duck-"));
    const dbPath = path.join(dir, "sample data.duckdb");
    const first = new DuckDBConnection({ dbPath });
    const second = new DuckDBConnection({ dbPath });
    const memory = [0, 1].map(() => new DuckDBConnection({ dbPath: ":memory:" }));
    try {
        await connect(first);
        const time = new Date("2026-06-17T11:04:23.234Z");
        const big = 9007199254740993n;
        const bytes = Buffer.from([0, 255, 42]);
        assert.deepEqual(await query(first, `select 42::int as i, 1.25::double as dbl, 123.45::decimal(9,2) as dec,
            '2026-06-17'::date as d, ?::timestamp as ts, ?::int as n, ?::boolean as b, ?::bigint as huge,
            ?::blob as bytes, '12:00:00.042'::time as tm, ?::varchar as s`, [time, null, false, big, bytes, ""]), [{
            i: 42, dbl: 1.25, dec: 123.45, d: new Date("2026-06-17"), ts: time,
            n: null, b: false, huge: big, bytes, tm: "12:00:00.042", s: "",
        }]);
        await assert.rejects(query(first, "select * from missing_relation"), /missing_relation/);
        await assert.rejects(first.commit(), /transaction/i);
        await query(first, "create table items (id int primary key, title varchar)");
        await query(first, "insert into items values (?, ?)", [1, "line\n'α"]);
        const result = sql => new Promise((resolve, reject) => {
            first.query(sql, (err, rows, fields, total, snapshot) =>
                err ? reject(err) : resolve({ rows, field: fields[0]?.name, total, snapshot }));
        });
        assert.deepEqual(await result("select 77::bigint as Count"), {
            rows: [{ Count: 77n }], field: "Count", total: undefined, snapshot: undefined,
        });
        assert.deepEqual(await result("update items set title = title"), {
            rows: [{ Count: 1n }], field: "Count", total: 1, snapshot: true,
        });
        assert.deepEqual(await result("update items set title = title returning id"), {
            rows: [{ id: 1 }], field: "id", total: 1, snapshot: true,
        });
        assert.equal((await result("update items set title = title; select id from items")).snapshot, true);
        requireTs("src/service/secretStore.ts");
        requireTs("src/model/database/connectionNode.ts");
        const { QueryPage } = requireTs("src/service/result/query.ts");
        for (const sql of ["select 9007199254740993::bigint as n, [777::bigint] as nested", "update items set title = title"]) {
            const { rows, snapshot, field } = await result(sql);
            const res = { sql, snapshot, data: rows, fields: [{ name: field }] };
            await QueryPage.adaptData({ connection: { dbType: "DuckDB" }, type: "DATA", res });
            assert.deepEqual(JSON.parse(JSON.stringify(res.data)), snapshot
                ? [{ Count: "1" }] : [{ n: "9007199254740993", nested: ["777"] }]);
            assert.equal(typeof rows[0][field], "bigint", "the driver keeps the exact native integer");
        }
        await verifyEmptyGrid(first, QueryPage);
        await connect(second);
        const read = db => query(db, "select * from items");
        await query(first, "begin");
        await query(first, "update items set title = 'transient'");
        assert.deepEqual(await read(second), [{ id: 1, title: "line\n'α" }]);
        await first.rollback();
        await query(second, "update items set title = 'fresh'");
        assert.deepEqual(await read(first), [{ id: 1, title: "fresh" }]);
        first.end();
        assert.deepEqual(await read(second), [{ id: 1, title: "fresh" }]);
        second.end();
        await Promise.all([connect(first), connect(second)]);
        second.end();
        assert.deepEqual(await read(first), [{ id: 1, title: "fresh" }]);

        await Promise.all(memory.map(connect));
        await query(memory[0], "create table local_only (id int)");
        await assert.rejects(query(memory[1], "select * from local_only"), /local_only/);
        console.log("DuckDB native types, bindings, errors, shared file and isolated transactions passed");
    } finally {
        for (const db of [first, second, ...memory]) db.end();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
