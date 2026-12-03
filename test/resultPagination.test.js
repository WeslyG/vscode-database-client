// Paging a result grid: which page to ask for, and how many rows the grid claims to have.
//
// The arithmetic lived in the message handler and in changePage, where the only way to see an edge
// was to click through pages. The edges are real: a "previous" click on the first page asked for
// page -1, and a result without a table (it carries a synthetic filter row) with no rows at all
// reported a total of -1.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const loadPagination = () => {
    const source = read(path.join("src", "vue", "result", "util", "pagination.js"))
        .replace(/^export default \{[\s\S]*?\};$/m, "")
        .replace(/^export /gm, "");
    return new Function(`${source}; return { nextPageOf, resolveTotal, pageRowsOf, refreshAfterWrite, FIRST_PAGE };`)();
};
const { nextPageOf, resolveTotal, pageRowsOf, refreshAfterWrite } = loadPagination();

// --- next / previous / jump
{
    assert.deepStrictEqual(nextPageOf({ current: 2, delta: 1, pageSize: 100 }), { pageNum: 3, pageSize: 100 });
    assert.deepStrictEqual(nextPageOf({ current: 2, delta: -1, pageSize: 100 }), { pageNum: 1, pageSize: 100 });
    assert.deepStrictEqual(nextPageOf({ current: 0, delta: -1, pageSize: 100 }), { pageNum: 0, pageSize: 100 },
        "previous on the first page stays on the first page, not -1");
    assert.deepStrictEqual(nextPageOf({ current: 5, delta: 9, pageSize: 50, jump: true }), { pageNum: 9, pageSize: 50 },
        "a jump is an absolute page");
    assert.deepStrictEqual(nextPageOf({ current: 5, delta: -9, pageSize: 50, jump: true }), { pageNum: 0, pageSize: 50 });
}

// --- the total when the server said it (Elasticsearch sends one)
{
    assert.deepStrictEqual(resolveTotal({ total: 1234, rows: [], pageSize: 100, tableCount: 0, isTableResult: false }), { total: 1234 });
    assert.deepStrictEqual(resolveTotal({ total: "42", rows: [], pageSize: 100, tableCount: 0, isTableResult: false }), { total: 42 });
    assert.deepStrictEqual(resolveTotal({ total: "not a number", rows: [], pageSize: 100, tableCount: 0, isTableResult: false }), { total: 0 });
}

// --- a full page of one table: the count is unknown, ask the server
{
    assert.deepStrictEqual(resolveTotal({ rows: new Array(100), pageSize: 100, tableCount: 1, isTableResult: true }),
        { needsCount: true });
}

// --- otherwise the page itself says how many rows there are
{
    assert.deepStrictEqual(resolveTotal({ rows: new Array(30), pageSize: 100, tableCount: 1, isTableResult: true }), { total: 30 });
    // a result without a table carries a filter row in front of the data
    const withFilter = pageRowsOf([{ id: 1 }, { id: 2 }], false);
    assert.deepStrictEqual(withFilter[0], { isFilter: true, content: "" }, "the filter row goes first");
    assert.deepStrictEqual(resolveTotal({ rows: withFilter, pageSize: 100, tableCount: 0, isTableResult: false }), { total: 2 });
    // and with no rows at all the total is zero, not minus one
    const empty = pageRowsOf([], false);
    assert.deepStrictEqual(resolveTotal({ rows: empty, pageSize: 100, tableCount: 0, isTableResult: false }), { total: 0 });
    assert.deepStrictEqual(resolveTotal({ rows: [], pageSize: 100, tableCount: 1, isTableResult: true }), { total: 0 });
}

// --- the filter row is added only where the grid expects it
{
    assert.deepStrictEqual(pageRowsOf([{ id: 1 }], true), [{ id: 1 }], "a table page has no filter row");
    const input = [{ id: 1 }];
    const out = pageRowsOf(input, false);
    assert.notStrictEqual(out, input, "the caller's array is not mutated");
    assert.strictEqual(input.length, 1);
}

// --- a write means the grid is stale
{
    assert.strictEqual(refreshAfterWrite({ message: "EXECUTE SUCCESS: Affected 3 Rows." }), true,
        "the message the server actually sends");
    assert.strictEqual(refreshAfterWrite({ message: "EXECUTE SUCCESS: Affected 0 Rows." }), true,
        "even zero affected rows is a write worth re-reading");
    assert.strictEqual(refreshAfterWrite({ message: "affected 12 rows" }), true);
    assert.strictEqual(refreshAfterWrite({ isInsert: true }), true);
    assert.strictEqual(refreshAfterWrite({ message: "EXECUTE SUCCESS" }), false);
    assert.strictEqual(refreshAfterWrite({}), false);
    assert.strictEqual(refreshAfterWrite(null), false);
}

// --- the page delegates
{
    const app = read(path.join("src", "vue", "result", "App.vue"));
    assert.match(app, /nextPageOf\(/, "changePage asks the module for the page");
    assert.match(app, /resolveTotal\(/, "the message handler asks the module for the total");
    assert.match(app, /refreshAfterWrite\(/, "and for whether to re-read");
    assert.ok(!/indexOf\("AffectedRows"\)/.test(app), "the page no longer scans the message itself");
}

console.log("resultPagination: page arithmetic, totals, the filter row and the stale-grid rule");
