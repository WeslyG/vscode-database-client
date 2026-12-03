// Every command the extension contributes has a handler.
//
// A command in package.json without a handler is a menu entry, a button or a keybinding that does
// nothing when it is used - and nothing in the build says so, because registering a subset of
// commands is perfectly valid. The table is assembled in extension.ts from four modules, so this
// walks the manifest against the keys those modules declare.
//
// The check is static: loading the command modules means loading the tree, the connection manager
// and the drivers, which is not what this test is about.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const pkg = JSON.parse(read("package.json"));
const contributed = pkg.contributes.commands.map((command) => command.command);

const groups = [
    "src/commands/connection.ts",
    "src/commands/object.ts",
    "src/commands/query.ts",
    "src/commands/remote.ts",
];
const source = groups.map(read).join("\n");

// CodeCommand members are used as computed keys: [CodeCommand.Refresh]: handler
const constants = read("src/common/constants.ts");
const enumStart = constants.indexOf("export enum CodeCommand");
const enumBody = constants.slice(enumStart, constants.indexOf("}", enumStart));
const codeCommands = {};
for (const match of enumBody.matchAll(/(\w+)\s*=\s*"([^"]+)"/g)) {
    codeCommands[match[1]] = match[2];
}

const handled = new Set();
for (const match of source.matchAll(/["'](dbclient\.[\w.]+)["']\s*:/g)) {
    handled.add(match[1]);
}
for (const match of source.matchAll(/\[CodeCommand\.(\w+)\]/g)) {
    const value = codeCommands[match[1]];
    assert.ok(value, `CodeCommand.${match[1]} is a real member`);
    handled.add(value);
}

// --- nothing is contributed without a handler
{
    const missing = contributed.filter((command) => !handled.has(command));
    assert.deepStrictEqual(missing, [], `commands in package.json without a handler: ${missing.join(", ")}`);
    assert.ok(contributed.length > 50, "the manifest still contributes the command set");
}

// --- every handler in the table is either contributed or reached from code
{
    const internal = [...handled].filter((command) => !contributed.includes(command));
    // these are registered for menus, code lenses and internal calls; keeping the list explicit
    // means a new one shows up in review instead of disappearing into the count
    const expected = new Set([
        "dbclient.history.view",
        "dbclient.user.sql",
        "dbclient.show.esIndex",
        "dbclient.table.find",
        "dbclient.table.filter",
        "dbclient.show.procedure",
        "dbclient.show.function",
        "dbclient.show.trigger",
        "dbclient.query.open",
        "dbclient.codeLens.run",
        "dbclient.ssh.file.open",
        "dbclient.redis.more",
        "dbclient.history.record",
    ]);
    for (const command of internal) {
        assert.ok(expected.has(command), `${command} is registered but not contributed: add it to the manifest or to the list`);
    }
}

// --- the four groups are actually assembled
{
    const extension = read("src/extension.ts");
    for (const name of ["connectionCommands", "objectCommands", "queryCommands", "remoteCommands"]) {
        assert.match(extension, new RegExp(`\\.\\.\\.${name}\\(`), `${name} is spread into initCommand`);
    }
    assert.match(extension, /initCommand\(\{/);
}

console.log(`commandCoverage: ${contributed.length} contributed commands, all with a handler`);
