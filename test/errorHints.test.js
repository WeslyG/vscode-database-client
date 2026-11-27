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

// a refused operation says what was refused, and that the connection itself is fine
const noperm = describeQueryError(
    new Error("NOPERM this user has no permissions to run the 'set' command or its subcommand"),
    { host: "127.0.0.1", port: 59101 }
);
assert.ok(noperm.startsWith('Permission denied on 127.0.0.1:59101: this user is not allowed to run "set"'), noperm);
assert.ok(noperm.includes("The connection itself works"), noperm);
assert.ok(noperm.includes("NOPERM"), "the driver's own words stay in parentheses");

const s3 = describeQueryError(
    new Error('Request failed with status code 403 <Code>AccessDenied</Code><Message>Access Denied</Message>'),
    { host: "127.0.0.1", port: 59000 }
);
assert.ok(s3.startsWith("Permission denied on 127.0.0.1:59000: the server refused the request: Access Denied."), s3);

const noauth = describeQueryError(new Error("NOAUTH Authentication required."), { host: "redis" });
assert.ok(noauth.includes("wants a password"), noauth);

const sqlDenied = describeQueryError(new Error('permission denied for table customers'), { host: "pg", port: 5432 });
assert.ok(sqlDenied.includes("no rights on that object"), sqlDenied);

// a cluster node answers with the node that owns the slot; saying "MOVED 15815 10.0.0.5:6379"
// leaves the user with nothing to do
const moved = describeQueryError(new Error("MOVED 15815 10.0.0.5:6379"), { host: "10.0.0.1", port: 6379 });
assert.match(moved, /another node of the cluster/);
assert.match(moved, /10\.0\.0\.5:6379/);
assert.match(moved, /does not follow cluster redirects/);

console.log("errorHints: an unreachable node says which endpoint and what to try");
