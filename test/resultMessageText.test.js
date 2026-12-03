// The line the result page shows for a write, and the link to the grid reloading.
//
// The grid reloads when the answer's message says "Affected N Rows". A write that matched nothing
// used to be treated as "not a write" before it even got a message (see writeAnswer); this is the
// other half - the formatter that produces the line the page looks for, for every count including
// zero.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root, requireTs } = require("./testSetup");

const { resultMessageText } = requireTs("src/service/result/resultMessageText.ts");
const { refreshAfterWrite } = requireTs("src/vue/result/util/pagination.js");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// --- a write, including the empty one, produces the line the grid watches for
{
    for (const affectedRows of [0, 1, 3, 250]) {
        const message = resultMessageText("DML", { affectedRows });
        assert.strictEqual(message, `EXECUTE SUCCESS: Affected ${affectedRows} Rows.`);
        assert.strictEqual(refreshAfterWrite({ message }), true,
            `a write of ${affectedRows} rows reloads the grid`);
    }
    assert.strictEqual(resultMessageText("DDL", { affectedRows: 1 }), "EXECUTE SUCCESS: Affected 1 Rows.");
}

// --- the other answers
{
    assert.strictEqual(resultMessageText("MESSAGE_BLOCK", {}), "EXECUTE SUCCESS !");
    assert.strictEqual(resultMessageText("ERROR", { message: "ORA-00942: table or view does not exist" }),
        "EXECUTE FAIL: &nbsp;&nbsp;ORA-00942: table or view does not exist.");
    assert.strictEqual(resultMessageText("DATA", { affectedRows: 1 }), undefined, "a grid has no such line");
    assert.strictEqual(resultMessageText("RUN", {}), undefined);
}

// --- an answer without a count says so instead of inventing one
{
    assert.strictEqual(resultMessageText("DML", undefined), "EXECUTE SUCCESS: Affected undefined Rows.");
}

// --- the page formats through this module
{
    const query = read("src/service/result/query.ts");
    assert.match(query, /resultMessageText\(queryParam\.type, queryParam\.res as DMLResponse\)/);
    assert.ok(!/EXECUTE SUCCESS: Affected \$\{/.test(query), "the format string is not inline any more");
}

console.log("resultMessageText: DML/DDL with every count, the generic block, an error, and the grid reload link");
