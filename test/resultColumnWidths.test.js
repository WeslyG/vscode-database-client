// How wide a grid column opens: the arithmetic that used to live in the header renderer.
//
// The rules are small but they decide whether a grid is readable: a column is as wide as its name,
// its type or the widest of the first rows, ten pixels per character, never under 70 and never
// over 150.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const loadWidths = () => {
    const source = read(path.join("src", "vue", "result", "util", "columnWidths.js"))
        .replace(/^export default \{[\s\S]*?\};$/m, "")
        .replace(/^export /gm, "");
    return new Function(`${source}; return { columnWidthOf, columnWidthsOf, MIN_WIDTH, MAX_WIDTH, WIDTH_SAMPLE_ROWS };`)();
};
const { columnWidthOf, columnWidthsOf, MIN_WIDTH, MAX_WIDTH, WIDTH_SAMPLE_ROWS } = loadWidths();

// --- a short name and short values stay at the minimum
{
    assert.strictEqual(columnWidthOf({ name: "id", type: "int" }, [{ id: 1 }]), MIN_WIDTH);
}

// --- a long value widens the column, ten pixels per character
{
    const rows = [{ name: "x".repeat(12) }];
    assert.strictEqual(columnWidthOf({ name: "name", type: "varchar" }, rows), 120);
}

// --- a long name widens it too, and the type counts as well
{
    assert.strictEqual(columnWidthOf({ name: "a".repeat(9), type: "int" }, []), 90);
    assert.strictEqual(columnWidthOf({ name: "a", type: "b".repeat(10) }, []), 100);
}

// --- the clamp: never below 70, never above 150
{
    assert.strictEqual(columnWidthOf({ name: "x", type: "y" }, [{ x: "z".repeat(400) }]), MAX_WIDTH);
    assert.strictEqual(columnWidthOf({ name: "", type: "" }, []), MIN_WIDTH);
    assert.strictEqual(columnWidthOf(null, []), MIN_WIDTH, "a field that is not there does not throw");
}

// --- only the first eleven rows are sampled, as the recursive version did
{
    const rows = Array.from({ length: 20 }, (_, index) => ({ c: index === 15 ? "w".repeat(30) : "s" }));
    assert.strictEqual(columnWidthOf({ name: "c", type: "text" }, rows), MIN_WIDTH, "a wide value past the sample is ignored");
    const near = Array.from({ length: 20 }, (_, index) => ({ c: index === WIDTH_SAMPLE_ROWS - 1 ? "w".repeat(9) : "s" }));
    assert.strictEqual(columnWidthOf({ name: "c", type: "text" }, near), 90, "the last sampled row counts");
}

// --- a row without the field does not throw and does not shrink the column
{
    assert.strictEqual(columnWidthOf({ name: "id", type: "int" }, [null, {}, { id: "abcd" }]), 70,
        "a missing field is skipped, not measured as the word undefined");
}

// --- a whole header at once
{
    const widths = columnWidthsOf([{ name: "id", type: "int" }, { name: "n".repeat(8), type: "text" }], [{ id: 1 }]);
    assert.deepStrictEqual(Object.keys(widths), ["id", "n".repeat(8)]);
    assert.strictEqual(widths.id, 70);
    assert.strictEqual(widths["n".repeat(8)], 80);
    assert.deepStrictEqual(columnWidthsOf(null, []), {});
}

// --- the page keeps only the cache
{
    const app = read(path.join("src", "vue", "result", "App.vue"));
    assert.ok(!/dynamic > 150/.test(app), "App.vue no longer computes the width itself");
    assert.match(app, /columnWidthOf\(field, this\.result\.data\)/, "it asks the module and caches the answer");
}

console.log("resultColumnWidths: clamping, sampling, a whole header, and the page keeps only the cache");
