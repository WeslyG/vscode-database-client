// The column header of the result grid, mounted from its .vue file.
//
// This is the first component the harness mounts rather than a function it calls: the template is
// compiled and rendered in happy-dom, so what a person sees in the header is what the test checks -
// the star for a column that cannot be empty, the column name, the type, and the tooltip that
// carries the comment.
const assert = require("assert");
const { mount } = require("./vueMount");

const header = (column, scopeColumn = { title: "id" }) => mount(
    "src/vue/result/component/Row/Header.vue",
    { scope: { column: scopeColumn }, column },
);

// --- a column that cannot be empty is marked
{
    const marked = header({ type: "int", nullable: "NO", comment: "the key" });
    assert.match(marked.html(), /color: #f94e4e/, "the star is drawn in red");
    assert.match(marked.html(), />\s*\*\s*</, "and it is a star");
    assert.match(marked.html(), /column-name/);
    assert.match(marked.html(), /id/, "the column name is shown");
    assert.match(marked.html(), /column-type">int/, "and its type");
}

// --- a nullable column is not marked
{
    const nullable = header({ type: "varchar", nullable: "YES" });
    assert.ok(!/f94e4e/.test(nullable.html()), "a column that may be empty has no star");
}

// --- the tooltip carries the comment, or the column name when there is no comment
{
    const withComment = header({ type: "int", nullable: "NO", comment: "primary key" });
    assert.match(withComment.html(), /content="primary key"/, "the comment is the tooltip");
    const withoutComment = header({ type: "int", nullable: "NO" });
    assert.match(withoutComment.html(), /content="id"/, "without a comment the tooltip is the column name");
}

// --- a column without metadata renders the name only
{
    const bare = header(undefined);
    assert.ok(!/f94e4e/.test(bare.html()), "no star without metadata");
    assert.ok(!/column-type/.test(bare.html()), "no type line without metadata");
    assert.match(bare.html(), /id/, "the name still comes from the table's own column");
}

// --- the tooltip rule itself
{
    const { component } = header({ type: "int" });
    assert.strictEqual(component.methods.getTip({ comment: "the key" }, { title: "id" }), "the key");
    assert.strictEqual(component.methods.getTip({}, { title: "id" }), "id", "no comment, the title");
    assert.strictEqual(component.methods.getTip(undefined, { title: "id" }), "id", "no metadata, the title");
}

console.log("resultHeaderComponent: star, name, type and tooltip, mounted from Header.vue");
