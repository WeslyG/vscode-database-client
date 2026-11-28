// Every node type the panel can show needs a menu: an empty one is drawn as a blank strip.
// The manifest is the source, so the check is "for each context value, something applies".
const assert = require("assert");
const { requireTs } = require("./testSetup");
const { evaluateWhen } = requireTs("src/common/whenClause.js");
const MENU = require("../src/common/connectionMenu.json");

const contexts = [
    "connection", "redisConnection", "database", "redisDb", "redisFolder", "redisKey",
    "table", "view", "column", "tableGroup", "catalog", "mongoTable", "esIndex",
    "kafkaConnection", "rabbitmqQueue", "s3Bucket", "ftpConnection", "sshConnection",
];

// a context with no matching entry is exactly what produced the blank strip
const bare = contexts.filter((contextValue) => {
    const context = { viewItem: contextValue, view: "dbclient.connections" };
    return !MENU.some((entry) => !entry.when || evaluateWhen(entry.when, context));
});
assert.deepStrictEqual(
    bare,
    [],
    `these context values have no menu entry and would need the fallback: ${bare.join(", ")}`
);

// the fallback the panel adds for a context the manifest does not know
assert.ok(MENU.some((entry) => entry.command === "dbclient.refresh"), "refresh exists as a command");

console.log(`connectionMenuContext: every context value has a menu entry (${contexts.length} checked)`);
