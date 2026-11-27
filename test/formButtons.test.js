// The connect form is built from child components (SQLite.vue, DuckDB.vue, ...), and a
// rule inside index.vue's <style scoped> block does not reach an element that is not the
// child's root. The button rules lived there, so SQLite drew "Choose Database File" and
// "Create Database File" as plain text: nothing said they were buttons. They have to stay
// in a global block.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const readConnectSource = require("./connectSource");

const root = path.resolve(__dirname, "..");
const form = readConnectSource();

// collect the style blocks with their scoped flag; the CSS itself lives in the files the
// blocks point at, so a src attribute is read from disk
const blocks = [];
const stylePattern = /<style([^>]*)>([\s\S]*?)<\/style>/g;
let match;
while ((match = stylePattern.exec(form)) !== null) {
  const attributes = match[1];
  const src = /\bsrc="([^"]+)"/.exec(attributes);
  const css = src
    ? fs.readFileSync(path.resolve(root, "src/vue/connect", src[1]), "utf8")
    : match[2];
  blocks.push({ scoped: /\bscoped\b/.test(attributes), css });
}
assert.ok(blocks.length >= 1, "index.vue has no style block");

const globalBlocks = blocks.filter((block) => !block.scoped);
assert.strictEqual(globalBlocks.length, 1, "expected exactly one global style block in index.vue");

const globalCss = globalBlocks[0].css;
for (const selector of [".button {", ".button--primary {", ".button--secondary {", ".button--danger {"]) {
  assert.ok(globalCss.includes(selector), `${selector} must live in the global style block`);
}

// and must not be duplicated back into the scoped one
const scopedCss = blocks.filter((block) => block.scoped).map((block) => block.css).join("\n");
assert.ok(!/^\.button\b/m.test(scopedCss), "button rules must not be in the scoped block: they never reach child components");

// tailwind's @apply is not processed in these blocks; it survives into the bundle as an
// invalid declaration, so plain CSS is required here
assert.ok(!/@apply\s/.test(globalCss), "the global style block must not use @apply");

// the components that use the classes
for (const file of ["src/vue/connect/component/SQLite.vue", "src/vue/connect/component/DuckDB.vue"]) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  assert.ok(/class="[^"]*\bbutton\b/.test(source), `${file} should use the shared button classes`);
  const classTokens = [...source.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/));
  assert.ok(!classTokens.includes("inline"), `${file}: the tailwind inline utility fights the button display`);
}

// the SQLite actions specifically
const sqlite = fs.readFileSync(path.join(root, "src/vue/connect/component/SQLite.vue"), "utf8");
assert.ok(sqlite.includes("button--secondary"), "the choose action should be a secondary button");
assert.ok(sqlite.includes("button--primary"), "the create action should be a primary button");

// the result line sits in the button row, so it has to line up with the buttons
assert.ok(/\.form-actions \.status-line\s*\{/.test(form), "the status line needs its in-row override");
const statusOverride = form.slice(form.indexOf(".form-actions .status-line {"));
assert.ok(/min-height:\s*32px/.test(statusOverride.slice(0, 200)), "the in-row status line should match the 32px buttons");
assert.ok(/margin-top:\s*0/.test(statusOverride.slice(0, 200)), "the in-row status line must not hang below the buttons");

console.log("formButtons: shared button styles are global and reach the child components");
