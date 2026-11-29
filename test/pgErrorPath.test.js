// A failing statement must be reported once, to whoever asked. Reporting it through the
// callback and then through an "error" event nobody subscribed to threw
// ERR_UNHANDLED_ERROR and took the extension host down: one typo in a query was enough.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const source = fs.readFileSync(path.join(root, "src/service/connect/postgreSqlConnection.ts"), "utf8");

const branch = source.slice(source.indexOf("if (err) {"), source.indexOf("} else if (!callback) {"));
// the ordering itself lives in answerError now, and its behaviour is covered by
// connectSupport.test.js; here it is enough that the branch goes through it
assert.match(branch, /answerError\(event, callback, err/, "the error is delivered through the shared path");
assert.ok(!/this\.end\(\)/.test(branch), "a bad statement does not close the connection");

const connect = source.slice(source.indexOf("connect(callback"), source.indexOf("enum TypeId"));
assert.match(connect, /on\("error", \(\) => this\.end\(\)\)/, "the client listeners are bound");
assert.match(connect, /this\.client\?\.end\(\)/, "closing twice is safe");

console.log("pgErrorPath: a query error is reported once, and never as an unhandled event");
