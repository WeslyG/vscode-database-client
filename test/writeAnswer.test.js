// Whether a statement's answer is a write with a row count - including a write that matched nothing.
//
// The page used to test `if (affectedRows)`, so a 0-row UPDATE or DELETE was not recognised as a
// write at all: no "Affected 0 Rows." message, and the grid did not reload. That is the case where a
// wrong WHERE clause should be visible.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root, requireTs } = require("./testSetup");

const { affectedRowsOf } = requireTs("src/service/result/writeAnswer.ts");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// --- writes, including the empty one
{
    assert.strictEqual(affectedRowsOf({ affectedRows: 3 }), 3);
    assert.strictEqual(affectedRowsOf({ affectedRows: 0 }), 0, "zero rows affected is still an answer");
    assert.strictEqual(affectedRowsOf({ affectedRows: 1, sql: "update t set a = 1" }), 1);
}

// --- everything that is not a write answer
{
    assert.strictEqual(affectedRowsOf(undefined), undefined, "a query result is not a write");
    assert.strictEqual(affectedRowsOf(null), undefined);
    assert.strictEqual(affectedRowsOf([]), undefined, "rows are an array, not a count");
    assert.strictEqual(affectedRowsOf([{ id: 1 }]), undefined);
    assert.strictEqual(affectedRowsOf({}), undefined);
    assert.strictEqual(affectedRowsOf({ affectedRows: "3" }), undefined, "a string count is not a count");
    assert.strictEqual(affectedRowsOf({ affectedRows: null }), undefined);
    assert.strictEqual(affectedRowsOf({ affectedRows: NaN }), undefined);
    assert.strictEqual(affectedRowsOf("EXECUTE SUCCESS"), undefined);
}

// --- the page uses it instead of a truthiness test
{
    const source = read("src/service/queryUnit.ts");
    assert.match(source, /const affectedRows = affectedRowsOf\(data\)/);
    assert.match(source, /if \(affectedRows !== undefined\)/, "zero is handled like any other count");
    assert.ok(!/if \(affectedRows\)/.test(source), "the truthiness test is gone");
}

console.log("writeAnswer: a count of zero is a write, and a query result is not");
