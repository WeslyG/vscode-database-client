// A failing statement must be reported once, to whoever asked. Reporting it through the
// callback and then through an "error" event nobody subscribed to threw
// ERR_UNHANDLED_ERROR and took the extension host down: one typo in a query was enough.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const source = fs.readFileSync(path.join(root, "src/service/connect/postgreSqlConnection.ts"), "utf8");

const branch = source.slice(source.indexOf("if (err) {"), source.indexOf("} else if (!callback) {"));
assert.match(branch, /if \(callback\) \{[\s\S]*?return/, "the callback path returns instead of falling through");
assert.match(branch, /listenerCount\("error"\)/, "the event is emitted only when someone listens");
assert.ok(!/this\.end\(\)/.test(branch), "a bad statement does not close the connection");

const connect = source.slice(source.indexOf("connect(callback"), source.indexOf("enum TypeId"));
assert.match(connect, /on\("error", \(\) => this\.end\(\)\)/, "the client listeners are bound");
assert.match(connect, /this\.client\?\.end\(\)/, "closing twice is safe");

console.log("pgErrorPath: a query error is reported once, and never as an unhandled event");
