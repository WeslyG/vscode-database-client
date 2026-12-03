// What the grid keeps when a new result arrives: the condition filter the person typed, or nothing.
//
// The rule was two branches inside the message handler, next to this.result and this.toolbar. It is
// data in and data out now, and these are its cases.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const loadPlan = () => {
    const source = read(path.join("src", "vue", "result", "util", "dataArrival.js"))
        .replace(/^export default \{[\s\S]*?\};$/m, "")
        .replace(/^export /gm, "");
    return new Function(`${source}; return { dataArrivalPlan };`)();
};
const { dataArrivalPlan } = loadPlan();

const filters = [{ field: "id", condition: ">", value: "10" }];

// --- a new statement resets the grid
{
    const plan = dataArrivalPlan({ sql: "select * from orders", baseTableSql: "", conditionFilters: [] });
    assert.strictEqual(plan.mode, "reset");
    assert.strictEqual(plan.conditionFilterApplying, false);
}

// --- a condition filter re-runs the same table: the grid keeps its structure and the filter
{
    const plan = dataArrivalPlan({
        applyingConditionFilter: true,
        baseTableSql: "select * from orders",
        conditionFilters: filters,
        sql: "select * from orders where id > 10",
    });
    assert.strictEqual(plan.mode, "clear", "columns and widths of the same table are kept");
    assert.strictEqual(plan.baseTableSql, "select * from orders", "the base statement is not replaced by the filtered one");
    assert.deepStrictEqual(plan.conditionFilters, filters, "the filter survives");
    assert.strictEqual(plan.conditionFilterApplying, false, "the flag is cleared once the answer arrives");
}

// --- the filter rows are copied, so the page cannot mutate the previous ones
{
    const previous = [{ field: "id", condition: ">", value: "10" }];
    const plan = dataArrivalPlan({ applyingConditionFilter: true, baseTableSql: "select 1", conditionFilters: previous, sql: "select 1 where id > 10" });
    plan.conditionFilters[0].value = "20";
    assert.strictEqual(previous[0].value, "10", "the caller's rows are untouched");
}

// --- a filter applied without a base statement falls back to the statement that answered
{
    const plan = dataArrivalPlan({ applyingConditionFilter: true, baseTableSql: "", conditionFilters: filters, sql: "select * from orders where id > 10" });
    assert.strictEqual(plan.baseTableSql, "select * from orders where id > 10");
}

// --- the page keeps no branch of its own
{
    const app = read(path.join("src", "vue", "result", "App.vue"));
    assert.match(app, /dataArrivalPlan\(/);
    assert.ok(!/applyingConditionFilter \? /.test(app), "the fallback is not in the page any more");
    assert.ok(!/handlerData\(response, /.test(app), "the dead sameTable argument is gone");
}

console.log("resultDataArrival: reset for a new statement, keep the filter and the base statement for a filtered re-run");
