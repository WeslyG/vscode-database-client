// The panel shows the driver's message as-is, and "All host(s) tried for query failed" tells
// nobody which host, or that the saved connection may simply be stale.
const assert = require("assert");
const { requireTs } = require("./testSetup");

const { describeQueryError } = requireTs("src/common/errorHints.ts");

const node = { host: "127.0.0.1", port: 59042 };

const unreachable = describeQueryError(
    new Error("All host(s) tried for query failed (tried: 127.0.0.1:59042 (ECONNREFUSED))"),
    node,
);
assert.match(unreachable, /No node answered at 127\.0\.0\.1:59042/, "it names the endpoint");
assert.match(unreachable, /refresh the connection/, "and suggests the fix");
assert.match(unreachable, /All host\(s\) tried/, "the original is kept");

const refused = describeQueryError(new Error("connect ECONNREFUSED 10.0.0.1:9042"), { host: "10.0.0.1", port: 9042 });
assert.match(refused, /Connection refused at 10\.0\.0\.1:9042/);

// anything else passes through untouched: inventing advice for an unknown error is worse
// than showing what the server said
assert.strictEqual(describeQueryError(new Error("Undefined column name id"), node), "Undefined column name id");

// a host that carries its own port is not printed twice, and a missing port is not printed
assert.match(describeQueryError(new Error("NoHostAvailable"), { host: "127.0.0.1:59200", port: null }), /at 127\.0\.0\.1:59200\./);
assert.match(describeQueryError(new Error("NoHostAvailable"), {}), /No node answered\./);

console.log("errorHints: an unreachable node says which endpoint and what to try");
