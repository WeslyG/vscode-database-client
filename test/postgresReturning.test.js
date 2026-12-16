const assert = require("node:assert/strict");
const { requireTs } = require("./testSetup");
requireTs("src/service/secretStore.ts");
requireTs("src/model/database/connectionNode.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const { PostgreSqlConnection } = requireTs("src/service/connect/postgreSqlConnection.ts");
const { QueryUnit } = requireTs("src/service/queryUnit.ts");
const { QueryPage } = requireTs("src/service/result/query.ts");
const { affectedRowsOf } = requireTs("src/service/result/writeAnswer.ts");

const insert = "INSERT INTO t VALUES (3) RETURNING id";
const noMatch = "UPDATE t SET id=4 WHERE id=0 RETURNING id";
const update = "UPDATE t SET id=4 WHERE id=3";
const remove = 'DELETE FROM t WHERE id=4 RETURNING id AS "affectedRows"';
const read = "SELECT id FROM t LIMIT 1";
const cte = "WITH changed AS (" + insert + ") SELECT * FROM changed";
const id = [{ name: "id", dataTypeID: 23 }];
const alias = [{ name: "affectedRows", dataTypeID: 23 }];
const results = {
    [insert]: { command: "INSERT", rows: [{ id: 3 }], fields: id, rowCount: 1 },
    [noMatch]: { command: "UPDATE", rows: [], fields: id, rowCount: 0 },
    [update]: { command: "UPDATE", rows: [], fields: [], rowCount: 1 },
    [remove]: { command: "DELETE", rows: [{ affectedRows: 4 }], fields: alias, rowCount: 1 },
    [read]: { command: "SELECT", rows: [{ id: 3 }], fields: id, rowCount: 1 },
    [cte]: { command: "SELECT", rows: [{ id: 3 }], fields: id, rowCount: 1 },
};
const script = [insert, noMatch, update, remove].join("; ");
class Fixture extends PostgreSqlConnection {
    createClient() {
        return { query(sql, done) {
            const answers = sql.split("; ").map(statement => results[statement]);
            done(null, answers.length === 1 ? answers[0] : answers);
        } };
    }
}

async function main() {
    const session = new Fixture({});
    const run = sql => QueryUnit.queryPromise(session, sql);
    const inserted = await run(insert);
    assert.deepEqual(inserted.rows, [{ id: 3 }]);
    assert.deepEqual(inserted.fields, id);
    assert.equal(inserted.total, 1);
    const empty = await run(noMatch);
    assert.deepEqual(empty.rows, []);
    assert.deepEqual(empty.fields, id);
    assert.equal(empty.total, 0);
    assert.equal((await run(update)).rows.affectedRows, 1);
    assert.equal((await run(read)).total, undefined, "a page size is not a SELECT total");
    assert.equal((await run(cte)).snapshot, true, "a SELECT can consume a write");
    const mixed = await run(script);
    assert.equal(mixed.snapshot, true);
    assert.deepEqual(mixed.rows, [[{ id: 3 }], [], { affectedRows: 1 }, [{ affectedRows: 4 }]]);
    assert.deepEqual(mixed.fields, [id, id, [], alias]);
    assert.equal(affectedRowsOf(Object.assign([{ affectedRows: 4 }], { affectedRows: 1 })), undefined);

    const messages = [];
    ConnectionManager.getConnection = async () => session;
    QueryPage.send = async message => { if (message.type !== "RUN") messages.push(message); };
    const node = { key: "script", dbType: "PostgreSQL" };
    await QueryUnit.runQuery(script, node);
    assert.deepEqual(messages.map(m => m.type), ["DATA", "DATA", "DML", "DATA"]);
    assert.deepEqual(messages[0].res.data, [{ id: 3 }]);
    assert.deepEqual(messages[1].res.data, []);
    assert.deepEqual(messages[1].res.fields, id);
    assert.equal(messages[1].res.total, 0);
    assert.equal(messages[2].res.affectedRows, 1);
    assert.deepEqual(messages[3].res.data, [{ affectedRows: 4 }]);
    assert.deepEqual(messages[3].res.fields, alias);
    assert.equal(messages[3].res.snapshot, true);
    await QueryPage.adaptData(messages[3]);
    assert.deepEqual(messages[3].res.columnList, [], "deleted rows are not an editable table");
    await QueryUnit.runQuery([read, cte].join("; "), node, { viewMode: "workspace", viewId: "workspace" });
    assert.equal(messages.at(-1).res.snapshot, true);
    assert.deepEqual(messages.at(-1).res.data, [{ id: 3 }]);
    await views(messages[3].res);
    console.log("postgresReturning: rows, typed empty grids, counts and mixed results");
}

async function views(result) {
    const { mount } = require("./vueMount");
    const { nextTick } = require("vue");
    global.ResizeObserver = window.ResizeObserver;
    for (const page of ["queryWorkspace", "result"]) {
        const events = [];
        const bridge = { on() { return this; }, emit(type) { events.push(type); } };
        const { app, container, vm } = mount(`src/vue/${page}/App.vue`, {}, {
            imports: {
                getVscodeEvent: () => bridge,
                ...require("../src/vue/result/util/columns.js").default,
                ...require("../src/vue/result/util/pagination.js"),
                ...require("../src/vue/result/util/dataArrival.js"),
                columnWidthOf: () => 90,
                sortSqlOf: sql => sql,
                util: {},
            },
            stubComponents: ["vxe-column"],
            globals: { $t: key => key },
        });
        const send = async (type, content) => {
            window.dispatchEvent(new window.MessageEvent("message", { data: { type, content } }));
            await nextTick();
        };
        if (page === "result") vm.$refs.dataTable.clearSort = () => {};
        await send("RUN", { sql: result.sql });
        await send("DATA", { ...structuredClone(result), dbType: "PostgreSQL" });
        assert.equal(vm.page.total, 1);
        await send("NEXT_PAGE", { sql: read, data: [{ id: 3 }] });
        vm.confirmExport({});
        if (page === "result") {
            vm.changePage(1);
            vm.sort({ field: "affectedRows", order: "asc" });
            vm.refresh();
            await send("DML", { message: "Affected 1 Rows." });
        } else {
            vm.jumpPage(2);
        }
        assert.deepEqual(events, ["init"], "grid actions must never repeat the write");
        assert.deepEqual(vm.result.data, [{ affectedRows: 4 }]);
        assert.match(container.textContent, /Read-only result/);
        container.querySelector("el-button").click();
        assert.deepEqual(events, ["init", "execute"], "the user can still run the SQL explicitly");
        app.unmount();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
