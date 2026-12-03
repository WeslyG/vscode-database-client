// A Mongo document can carry two hundred fields. The grid used to draw a column for every one of
// them, so the first screen of such a document was a wall of headers, and the column picker was a
// list of two hundred checkboxes.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// the helper is an ES module; the test needs its functions, not its module wrapper
const loadColumns = () => {
    const source = read(path.join("src", "vue", "result", "util", "columns.js"))
        .replace(/^export default \{[\s\S]*?\};$/m, "")
        .replace(/^export /gm, "");
    return new Function(`${source}; return { INITIAL_COLUMN_LIMIT, columnNames, initialColumns, selectVisibleFields, hiddenColumnCount, columnMeta };`)();
};
const columns = loadColumns();

const fields = (names) => names.map((name) => ({ name }));
const range = (count, prefix = "field_") => Array.from({ length: count }, (_, index) => `${prefix}${index}`);

// --- a wide document opens readable
{
    const wide = fields(range(200));
    const shown = columns.initialColumns(wide);
    assert.strictEqual(shown.length, columns.INITIAL_COLUMN_LIMIT, "the grid opens with a limited number of columns");
    assert.ok(columns.INITIAL_COLUMN_LIMIT > 0 && columns.INITIAL_COLUMN_LIMIT <= 50, "the limit is a number a person can scan");
    assert.deepStrictEqual(shown, range(30), "and they are the first fields the statement returned");
    assert.strictEqual(columns.hiddenColumnCount(wide, shown), 170, "the rest is counted, not silently dropped");
}

// --- a normal result is untouched
{
    const narrow = fields(["id", "name", "amount"]);
    assert.deepStrictEqual(columns.initialColumns(narrow), ["id", "name", "amount"], "a small result shows every column");
    assert.strictEqual(columns.hiddenColumnCount(narrow, columns.initialColumns(narrow)), 0, "and hides none");
}

// --- "show all" is the same function with no limit
{
    const wide = fields(range(200));
    assert.strictEqual(columns.initialColumns(wide, 0).length, 200, "no limit means every column");
    assert.strictEqual(columns.hiddenColumnCount(wide, columns.initialColumns(wide, 0)), 0);
}

// --- nothing explodes on the shapes a driver can return
{
    assert.deepStrictEqual(columns.initialColumns(undefined), []);
    assert.deepStrictEqual(columns.initialColumns(null), []);
    assert.deepStrictEqual(columns.initialColumns([]), []);
    assert.deepStrictEqual(columns.initialColumns([null, {}, { name: "" }, { name: "id" }]), ["id"], "nameless fields are skipped");
    assert.deepStrictEqual(columns.selectVisibleFields(undefined, undefined), []);
    assert.strictEqual(columns.hiddenColumnCount(undefined, undefined), 0);
    assert.strictEqual(columns.columnMeta(undefined, "id"), undefined);
    assert.strictEqual(columns.columnMeta([{ name: "id" }], undefined), undefined);
}

// --- the selection is compared case-insensitively: a field named userId could never be unchecked
// while the checkbox carried the original case
{
    const upper = fields(["userId", "OrderId", "plain"]);
    assert.deepStrictEqual(columns.initialColumns(upper), ["userid", "orderid", "plain"], "names are stored lowercased");
    assert.deepStrictEqual(
        columns.selectVisibleFields(upper, ["userid", "PLAIN"]).map((field) => field.name),
        ["userId", "plain"],
        "the original field objects come back, matched by name",
    );
    assert.deepStrictEqual(
        columns.selectVisibleFields(fields(["b", "a"]), ["a"]).map((field) => field.name),
        ["a"],
        "the statement order is kept, not the picker order",
    );
    assert.deepStrictEqual(columns.selectVisibleFields(upper, []), [], "nothing selected, nothing drawn");
}

// --- the header metadata belongs to the column it is drawn over. It used to be columnList[index],
// where index was the position in the visible list: hiding one column moved every type one left
{
    const columnList = [
        { name: "id", type: "int", nullable: "NO" },
        { name: "name", type: "varchar", nullable: "YES" },
    ];
    assert.strictEqual(columns.columnMeta(columnList, "name").type, "varchar", "the metadata of the named column");
    assert.strictEqual(columns.columnMeta(columnList, "NAME").type, "varchar", "matched case-insensitively");
    assert.strictEqual(columns.columnMeta(columnList, "missing"), undefined, "a field with no metadata is allowed");
}

// --- the page wires all of it
{
    const app = read(path.join("src", "vue", "result", "App.vue"));
    assert.match(app, /import \{[^}]*initialColumns[^}]*\} from "\.\/util\/columns"/, "the grid uses the helper");
    assert.match(app, /v-for="field in visibleFields"/, "it draws the visible fields, not every field");
    assert.doesNotMatch(app, /showColumns\.includes\(field\.name\.toLowerCase\(\)\)/, "the inline filter is gone");
    assert.match(app, /this\.toolbar\.showColumns = initialColumns\(this\.result\.fields\)/, "a result opens with the limit");
    assert.match(app, /showAllColumns\(\)[\s\S]{0,120}initialColumns\(this\.result\.fields, 0\)/, "and can be expanded to everything");
    assert.match(app, /<span v-if="hiddenColumns > 0"[\s\S]{0,240}Show all/, "the page says how much is hidden");
    assert.match(app, /columnOf\(field\)/, "the header gets its own metadata");

    const header = read(path.join("src", "vue", "result", "component", "Row", "Header.vue"));
    assert.doesNotMatch(header, /columnList\[index\]/, "the header does not read metadata by position");
    assert.match(header, /props: \["scope", "column"\]/, "it takes the metadata as a prop");

    const controller = read(path.join("src", "vue", "result", "component", "Row", "Controller.vue"));
    assert.match(controller, /:value="column\.value"/, "the checkbox carries the stored (lowercased) name");
    assert.match(controller, /filteredColumns/, "a long list can be searched");
    assert.match(controller, /showAll\(\)[\s\S]{0,120}showNone\(\)/, "all and none are one click away");

    for (const file of [path.join("src", "vue", "result", "i18n", "lang", "ru.js"), path.join("src", "vue", "result", "i18n", "lang", "zh.js")]) {
        const dictionary = read(file);
        for (const key of ["Showing {0} of {1} columns", "Show all", "Filter columns", "All", "None"]) {
            assert.ok(dictionary.includes(`'${key}'`), `${path.basename(file)}: "${key}" is translated`);
        }
    }
}

console.log(`wideResultColumns: ${columns.INITIAL_COLUMN_LIMIT} columns by default, 170 of 200 counted as hidden, header metadata by name, picker searchable`);
