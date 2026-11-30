"use strict";
/**
 * Result cells are data. Elasticsearch is the one database whose answer carries markup, and
 * only its highlight tags may survive; a document holding a script tag must not run.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, root } = require("./testSetup.js");

const { markupSafe, cellTitle } = requireTs("src/vue/result/util/markupSafe.js");

// --- markup in data stays data
assert.strictEqual(markupSafe("<b>bold</b>"), "&lt;b&gt;bold&lt;/b&gt;", "tags in a document are shown, not run");
assert.strictEqual(markupSafe('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;', "attributes are escaped");
assert.strictEqual(markupSafe("a & b"), "a &amp; b", "ampersands survive");
assert.strictEqual(markupSafe("it's"), "it&#39;s", "quotes survive");
assert.strictEqual(markupSafe(42), "42", "numbers are fine");
assert.strictEqual(markupSafe(null), "", "nothing is nothing");

// --- the one exception: highlight tags Elasticsearch itself added
assert.strictEqual(markupSafe("<em>match</em>"), "<em>match</em>", "highlights still render");
assert.strictEqual(
    markupSafe("<em>a</em> and <b>b</b>"),
    "&lt;em&gt;a&lt;/em&gt; and &lt;b&gt;b&lt;/b&gt;",
    "a value carrying its own tags keeps none, highlights included",
);
assert.strictEqual(markupSafe("<script>x</script>"), "&lt;script&gt;x&lt;/script&gt;", "and nothing else");
assert.strictEqual(
    markupSafe("<em onclick='x'>a</em>"),
    "&lt;em onclick=&#39;x&#39;&gt;a&lt;/em&gt;",
    "a highlight tag with attributes is not a highlight tag",
);

// --- a deep document is one long cell; the tooltip carries all of it
const deep = JSON.stringify({ level1: { level2: { level3: { level4: { bottom: true } } } } });
assert.strictEqual(cellTitle(deep), deep, "the whole value, so a deep document can be read");
assert.strictEqual(cellTitle(null), "", "a null cell has nothing to say");
assert.ok(cellTitle("x".repeat(5000)).length <= 4001, "a megabyte tooltip would freeze the window");

// --- and the grid actually uses both
const row = fs.readFileSync(path.resolve(root, "src/vue/result/component/Row/index.vue"), "utf8");
assert.match(row, /:title="cellTitle\(scope\.row\[scope\.column\.title\]\)"/, "every cell carries its value as a tooltip");
assert.match(row, /v-html='markupSafe\(dataformat\(/, "the Elasticsearch cell goes through the escape");
assert.doesNotMatch(row, /v-html='dataformat\(/, "and no cell injects raw data as markup");

console.log("resultCell: cells are data, highlights survive, deep values are readable");
