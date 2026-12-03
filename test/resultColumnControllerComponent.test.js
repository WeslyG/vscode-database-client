// The column picker of the result grid, mounted from its .vue file.
//
// The selection is stored lowercased, so a field named userId can be unchecked at all - that rule
// and the search box are the reason this component exists. The harness mounts it with a result and
// a toolbar, and the computed values are called with the same `this` the component would have.
const assert = require("assert");
const { mount } = require("./vueMount");

const fields = [
    { name: "userId" },
    { name: "Name" },
    null,
    {},
    { name: "" },
];
const mountPicker = (search = "") => {
    const toolbar = { showColumns: [] };
    const mounted = mount(
        "src/vue/result/component/Row/Controller.vue",
        { result: { fields }, toolbar },
        { globals: { $t: (message) => message } },
    );
    const { component } = mounted;
    const context = { result: { fields }, toolbar, search };
    const columns = component.computed.columns.call(context);
    // computed properties see each other through `this`, the same way the component does
    const withColumns = { ...context, columns };
    return {
        ...mounted,
        toolbar,
        columns,
        filtered: (needle) => component.computed.filteredColumns.call({ ...withColumns, search: needle }),
        showAll: () => component.methods.showAll.call(withColumns),
        showNone: () => component.methods.showNone.call(withColumns),
    };
};

// --- a column is identified by its lowercased name
{
    const picker = mountPicker();
    assert.deepStrictEqual(picker.columns, [
        { name: "userId", value: "userid" },
        { name: "Name", value: "name" },
    ], "empty and missing fields are skipped, the value is lowercased");
    assert.match(picker.html(), /userId/, "the real name is what a person reads");
}

// --- the search box filters by name, case-insensitively
{
    const picker = mountPicker();
    assert.deepStrictEqual(picker.filtered("user").map((column) => column.name), ["userId"]);
    assert.deepStrictEqual(picker.filtered("NAME").map((column) => column.name), ["Name"]);
    assert.deepStrictEqual(picker.filtered("  name  ").map((column) => column.name), ["Name"], "the query is trimmed");
    assert.strictEqual(picker.filtered("nothing").length, 0);
    assert.strictEqual(picker.filtered("").length, 2, "an empty search shows everything");
}

// --- all and none write the same values the grid stores
{
    const picker = mountPicker();
    picker.showAll();
    assert.deepStrictEqual(picker.toolbar.showColumns, ["userid", "name"], "selecting all stores the lowercased values");
    picker.showNone();
    assert.deepStrictEqual(picker.toolbar.showColumns, []);
}

// --- a result without fields does not throw
{
    const { component } = mount("src/vue/result/component/Row/Controller.vue", { result: {}, toolbar: { showColumns: [] } }, { globals: { $t: (m) => m } });
    assert.deepStrictEqual(component.computed.columns.call({ result: {} }), []);
}

console.log("resultColumnControllerComponent: lowercased values, search, all and none, mounted from Controller.vue");
