// The result page's own rules, evaluated from its .vue file.
//
// App.vue is the page that draws a result: whether it may show a table at all, whether cells can be
// edited, how the search box filters rows, and what SQL the condition filter starts from. Those are
// computed properties, and they are the page's behaviour - they used to be readable only in the
// file. The harness loads the component with its imports stubbed and calls each computed with the
// `this` the page would have; the page itself is not mounted (it needs the webview bridge).
const assert = require("assert");
const { loadComponent } = require("./vueMount");
const { requireTs } = require("./testSetup");

const wrapper = requireTs("src/common/wrapper.js");
const { quoteLiteral } = requireTs("src/common/sqlValue.js");
const { component } = loadComponent("src/vue/result/App.vue", {
    imports: {
        getVscodeEvent: () => ({ on: () => ({}), emit: () => undefined, destroy: () => undefined }),
        initialColumns: () => [],
        selectVisibleFields: () => [],
        hiddenColumnCount: () => 0,
        columnMeta: () => ({}),
        deleteStatementOf: () => ({}),
        columnWidthOf: () => 70,
        sortSqlOf: () => "",
        nextPageOf: () => ({}),
        resolveTotal: () => ({}),
        pageRowsOf: () => [],
        refreshAfterWrite: () => false,
        dataArrivalPlan: () => ({}),
        util: {},
        wrapByDb: wrapper.wrapByDb,
        resolveLocale: () => "en",
    },
});
const computed = (name, context) => component.computed[name].call(context);

const page = (result, extra = {}) => ({
    result,
    update: { editList: [], lock: false },
    table: { search: "" },
    toolbar: { conditionFilters: [] },
    baseTableSql: "",
    ...extra,
});

const table = (extra = {}) => ({
    tableCount: 1,
    table: "orders",
    dbType: "MySQL",
    columnList: [{ name: "id" }],
    ...extra,
});

// --- a table result is a single table with columns, and not a document store
{
    assert.strictEqual(computed("isTableResult", page(table())), true);
    // the computed returns whatever the && chain produced, so "no table" is an empty string, not
    // false: the page only ever tests it for truthiness
    for (const [why, result] of [
        ["several tables", table({ tableCount: 2 })],
        ["no table", table({ table: "" })],
        ["no columns", table({ columnList: [] })],
        ["no column list", table({ columnList: undefined })],
        ["Mongo", table({ dbType: "MongoDB" })],
        ["Elasticsearch", table({ dbType: "ElasticSearch" })],
    ]) {
        assert.ok(!computed("isTableResult", page(result)), `${why} is not a table result`);
    }
}

// --- a cell can be edited when there is a key and one table
{
    assert.strictEqual(computed("editable", page(table({ primaryKey: "id" }))), true);
    assert.ok(!computed("editable", page(table())), "no key, no edit");
    assert.ok(!computed("editable", page(table({ primaryKey: "id", tableCount: 2 }))), "a join has no single row");
}

// --- the search box filters the rows it shows, case-insensitively, without touching the data
{
    const rows = [{ name: "Alpha" }, { name: "beta" }, { name: "GAMMA" }];
    const context = page({ data: rows }, { table: { search: "a" } });
    const filtered = computed("filterData", context);
    assert.strictEqual(filtered.length, 3, "every row contains an a");
    assert.strictEqual(computed("filterData", page({ data: rows }, { table: { search: "bet" } })).length, 1);
    assert.strictEqual(computed("filterData", page({ data: rows }, { table: { search: "ZZZ" } })).length, 0);
    assert.strictEqual(computed("filterData", page({ data: rows }, { table: { search: "" } })).length, 3,
        "an empty search shows everything");
    assert.strictEqual(context.result.data.length, 3, "the result rows are not filtered in place");
}

// --- a pending edit means the grid has changes to lose
{
    assert.strictEqual(computed("hasChanged", page(table(), { update: { editList: [] } })), false);
    assert.strictEqual(computed("hasChanged", page(table(), { update: { editList: { 0: { id: 1 } } } })), true);
}

// --- how many columns a row has
{
    assert.strictEqual(computed("columnCount", page({ data: [{ a: 1, b: 2 }] })), 2);
    assert.strictEqual(computed("columnCount", page({ data: [] })), 0);
    assert.strictEqual(computed("columnCount", page({})), 0);
}

// --- the condition filter starts from the statement the grid was opened with
{
    const notATable = page({ sql: "select 1", dbType: "MongoDB", tableCount: 0 });
    assert.strictEqual(computed("generatedFilterSql", notATable), "select 1",
        "without a table the statement is used as it is");

    const filtered = page(table({ sql: "select * from orders" }), {
        // the page reaches these through its computed and its mixin, so the context carries them
        isTableResult: true,
        wrapQuote: (type, value) => quoteLiteral(type, value, "MySQL"),
        baseTableSql: "select * from orders",
        toolbar: { conditionFilters: [{ enabled: true, field: "id", operator: ">", value: "10", type: "int" }] },
    });
    const sql = computed("generatedFilterSql", filtered);
    assert.match(sql, /select \* from orders/, "the base statement is kept");
    assert.match(sql, /id\s*>\s*10/, "and the filter is applied");
}

// --- the page's rules are the ones in the file
{
    assert.ok(component.computed.isTableResult, "isTableResult is read from App.vue");
    assert.ok(component.methods.deleteConfirm, "and the delete dialog is the page's own");
    assert.ok(component.methods.sort, "as is the sort handler");
}

console.log("resultAppComputeds: table result, editability, search filter, pending edits, column count, filter SQL");
