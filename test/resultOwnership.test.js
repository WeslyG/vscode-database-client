const assert = require("node:assert/strict");
const { test } = require("node:test");
const { requireTs } = require("./testSetup");
requireTs("src/service/secretStore.ts");
const { ConnectionNode } = requireTs("src/model/database/connectionNode.ts");
const { QueryUnit } = requireTs("src/service/queryUnit.ts");
const { QueryPage } = requireTs("src/service/result/query.ts");
const { QueryWorkspacePage } = requireTs("src/service/result/queryWorkspace.ts");
const { ExportService } = requireTs("src/service/export/exportService.ts");
const { ViewManager } = requireTs("src/common/viewManager.ts");
const { Global } = requireTs("src/common/global.ts");
const { SqliteConnection } = requireTs("src/service/connect/sqliteConnection.ts");
Global.context = { extensionPath: __dirname, globalState: { get: (_, fallback) => fallback } };
requireTs("src/service/common/databaseCache.ts").DatabaseCache.initCache();

function views(t) {
    const panels = new Map();
    t.mock.method(ViewManager, "createWebviewPanel", async option => {
        const panel = panels.get(option.type) ?? { events: [], actions: {} };
        panels.set(option.type, panel);
        await option.eventHandler({ panel,
            on(key, fn) { panel.actions[key] = fn; return this; },
            emit(key, payload) { panel.events.push({ key, payload }); },
        });
        panel.actions.init();
    });
    return panels;
}

const data = () => ({ sql: "select * from items", fields: [{ name: "id" }], data: [{ id: 1 }] });
const statements = [{ sql: "update items set v=2 where id=1" }];

test("A failed query on another profile never adopts the first grid's edits", async t => {
    const panels = views(t);
    const a = new ConnectionNode("a", { dbType: "SQLite", dbPath: "a.db" });
    const b = new ConnectionNode("b", { dbType: "SQLite", dbPath: "b.db" });
    const saved = t.mock.method(QueryUnit, "saveGrid", async () => true);
    await QueryPage.send({ connection: a, type: "DATA", res: data() });
    const [first] = panels.values();
    const { resultId } = first.events[0].payload;
    first.actions.dataModify({ resultId });
    for (const type of ["RUN", "ERROR"]) {
        await QueryPage.send({ connection: b, type, res: { sql: "invalid", message: "failed" } });
    }
    assert.equal(panels.size, 2);
    const second = [...panels.values()][1];
    await second.actions.saveModify({ resultId, statements });
    assert.equal(saved.mock.callCount(), 0);
    await first.actions.saveModify({ resultId, statements });
    assert.equal(saved.mock.calls[0].arguments[0], a);
    assert.ok(resultId);
    assert.deepEqual(first.events.at(-1), { key: "updateSuccess", payload: { resultId } });
    await QueryPage.send({ connection: a, type: "DATA", res: data() });
    const next = first.events.at(-1).payload.resultId;
    assert.notEqual(next, resultId);
    await first.actions.saveModify({ resultId, statements });
    await first.actions.saveModify({ statements });
    assert.equal(saved.mock.callCount(), 1, "the old or unversioned batch must not run");
    await first.actions.saveModify({ resultId: next, statements });
    assert.equal(saved.mock.callCount(), 2);
});

test("SQLite session-local rows cannot be edited through a different connection", async t => {
    const fs = require("node:fs");
    const dir = fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "dbclient-shadow-"));
    const db = new SqliteConnection({ dbPath: require("node:path").join(dir, "main.db") });
    t.after(() => { db.end(); fs.rmSync(dir, { recursive: true, force: true }); });
    const run = sql => QueryUnit.queryPromise(db, sql, false);
    await run("create table items(id integer primary key, v text)");
    await run("insert into items values(1, 'main')");
    await run("create temp table items as select 1 as id, 'temp' as v");
    await run("attach ':memory:' as other");
    await run("create table other.items as select 1 as id, 'attached' as v");
    for (const [sql, expected] of [
        ["select * from items", "temp"],
        ["select * from other.items", "attached"],
        ["select m.id, t.v from main.items m join temp.items t using(id)", "temp"],
    ]) {
        const result = await run(sql);
        assert.equal(result.rows[0].v, expected);
        assert.equal(result.snapshot, true, sql);
        assert.equal(result.total, 1);
    }
    await run("drop table temp.items");
    const main = await run("select * from items");
    assert.equal(main.rows[0].v, "main");
    assert.ok(!main.snapshot);
});

test("SQLite RETURNING gives an exact immutable snapshot including empty and CTE writes", async () => {
    const db = new SqliteConnection({ dbPath: ":memory:" });
    const run = sql => QueryUnit.queryPromise(db, sql, false);
    try {
        await run("create table dst(n)");
        await run("create table src(n)");
        await run("with recursive nums(n) as (select 1 union all select n+1 from nums where n<100) insert into src select n from nums");
        const full = await run("/* page */ insert into dst(n) select n from src returning n");
        assert.equal(full.total, 100);
        assert.equal(full.snapshot, true);
        for (const sql of ["update dst set n=0 where 0 returning n", "with t as (select 0) delete from dst where 0 returning n"]) {
            const empty = await run(sql);
            assert.equal(empty.total, 0);
            assert.equal(empty.snapshot, true);
        }
        assert.equal((await run("select count(*) as n from dst")).rows[0].n, 100);
        assert.ok(!(await run("-- lead\nselect * from dst")).snapshot);
    } finally {
        db.end();
    }
});

test("The host refuses count, paging, save or export for a snapshot on either page", async t => {
    const panels = views(t);
    const node = new ConnectionNode("local", { dbType: "SQLite", dbPath: ":memory:" });
    const execute = t.mock.method(node, "execute", async () => []);
    const save = t.mock.method(QueryUnit, "saveGrid", async () => true);
    const exported = t.mock.method(ExportService.prototype, "export", async () => {});
    const result = { ...data(), sql: "insert into dst select n from src returning n", snapshot: true };
    await QueryPage.send({ connection: node, type: "DATA", res: result });
    await QueryWorkspacePage.open(node, "", { type: "DATA", content: result });
    for (const panel of panels.values()) {
        const { resultId, sql } = panel.events[0].payload;
        await panel.actions.count?.({ resultId, sql });
        await panel.actions.next({ resultId, sql, pageNum: 1, pageSize: 1 });
        await panel.actions.export({ resultId, option: { sql, type: "csv" } });
        await panel.actions.saveModify?.({ resultId, statements });
    }
    assert.deepEqual([execute, save, exported].map(fn => fn.mock.callCount()), [0,0,0]);
});

test("The workspace closes stale export options on a new run", async () => {
    const { mount } = require("./vueMount");
    const { nextTick } = require("vue");
    const { app, vm } = mount("src/vue/queryWorkspace/App.vue", {}, {
        imports: { getVscodeEvent: () => ({ on() { return this; }, emit() {} }) },
        stubComponents: ["vxe-column"],
        globals: { $t: key => key },
    });
    try {
        vm.handleMessage({ data: { type: "DATA", content: { ...data(), resultId: "current" } } });
        await nextTick();
        assert.equal(vm.canExport, true);
        vm.exportOption.visible = true;
        vm.handleMessage({ data: { type: "RUN", content: { sql: "select missing" } } });
        vm.handleMessage({ data: { type: "ERROR", content: { message: "missing" } } });
        assert.equal(vm.exportOption.visible, false);
        assert.equal(vm.canExport, false);
    } finally {
        app.unmount();
    }
});

test("The mounted grid keeps pending rows on stale acknowledgements and pages", async () => {
    const { mount } = require("./vueMount");
    const { nextTick } = require("vue");
    global.ResizeObserver = window.ResizeObserver;
    const events = [];
    const actions = {};
    const bridge = { on(key, fn) { actions[key] = fn; return this; }, emit(key, payload) { events.push({ key, payload }); } };
    const { app, vm } = mount("src/vue/result/App.vue", {}, {
        imports: {
            getVscodeEvent: () => bridge,
            ...require("../src/vue/result/util/columns.js").default,
            ...require("../src/vue/result/util/pagination.js"),
            ...require("../src/vue/result/util/dataArrival.js"),
            columnWidthOf: () => 90,
            util: {},
        },
        stubComponents: ["vxe-column"],
        globals: { $t: key => key, $message() {} },
    });
    try {
        vm.$refs.dataTable.clearSort = () => {};
        vm.$refs.editor.buildUpdateStatement = () => statements[0];
        const send = async (type, content) => {
            window.dispatchEvent(new window.MessageEvent("message", { data: { type, content } }));
            await nextTick();
        };
        const resultId = "current";
        await send("DATA", { ...data(), total: 1, resultId });
        vm.update.editList = [{ id: 3 }];
        vm.sendToVscode("dataModify");
        vm.buildConditionRow = () => ({});
        vm.clearConditionFilters();
        assert.equal(vm.table.loading, false, "the pending row can still be saved after clearing filters");
        vm.sort({ prop: "id", order: "asc" });
        vm.applyConditionFilters();
        vm.refresh();
        assert.equal(events.filter(event => event.key === "execute").length, 0);
        assert.equal(vm.table.loading, false);
        vm.save();
        assert.deepEqual(events.at(-1), { key: "saveModify", payload: { resultId, statements } });
        actions.updateSuccess({ resultId: "other" });
        actions.updateFail({ resultId: "other" });
        assert.equal(vm.update.lock, true);
        await send("NEXT_PAGE", { resultId: "other", data: [] });
        assert.equal(vm.result.data[0].id, 1);
        actions.updateFail({ resultId });
        assert.equal(vm.update.lock, false);
        assert.equal(vm.update.editList[0].id, 3);
        vm.save();
        actions.updateSuccess({ resultId });
        assert.equal(vm.result.data[0].id, 3);
        assert.deepEqual(vm.update.editList, []);
    } finally {
        app.unmount();
    }
});
