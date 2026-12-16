// One record per database type. The point of the registry is that a type cannot be half
// wired: the connector, the dialect, the page service, the dump and the import all come
// from the same entry, and a missing entry is a test failure rather than a switch that
// silently falls through to MySQL.
//
// This reads the registry rather than loading it: the module graph reaches every connector,
// and a connector extends Node, whose module imports the managers that import the registry.
// Webpack orders that cycle; plain Node does not, which is why the live probes exist.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

const constants = read("src/common/constants.ts");
const enumBody = constants.match(/enum DatabaseType \{([\s\S]*?)\}/)[1];
const types = [...enumBody.matchAll(/=\s*"([^"]+)"/g)].map((match) => match[1]);
assert.ok(types.length >= 15, `the enum still lists the databases (${types.length})`);

const registry = read("src/service/databaseTypes.ts").replaceAll("\r\n", "\n");

// --- every enum member has an entry, and every entry is an enum member
const entries = [...registry.matchAll(/\[DatabaseType\.([A-Z0-9_]+)\]:\s*\{/g)].map((match) => match[1]);
const enumNames = [...enumBody.matchAll(/([A-Z0-9_]+)\s*=\s*"([^"]+)"/g)].map((match) => match[1]);
assert.deepStrictEqual(
    [...entries].sort(),
    [...enumNames].sort(),
    "the registry and the enum list the same types",
);

// --- an entry names all five pieces, directly or through one of the shared blocks
const sharedBlocks = {};
for (const match of registry.matchAll(/const (\w+) = \{\n([\s\S]*?)\n\};/g)) {
    sharedBlocks[match[1]] = match[2];
}
assert.ok(Object.keys(sharedBlocks).length >= 2, "the shared blocks are found");

for (const name of entries) {
    const start = registry.indexOf(`[DatabaseType.${name}]:`);
    const next = registry.indexOf("[DatabaseType.", start + 1);
    const block = registry.slice(start, next < 0 ? undefined : next);
    let body = block;
    for (const [alias, sharedBody] of Object.entries(sharedBlocks)) {
        if (block.includes(`...${alias},`)) {
            body += `\n${sharedBody}`;
        }
    }
    for (const piece of ["connector:", "dialect:", "page:", "dump:", "import:"]) {
        assert.ok(body.includes(piece), `${name} declares ${piece}`);
    }
}

// --- an unknown or missing type is MySQL, which is what every switch here defaulted to
assert.match(registry, /databaseDescriptors\[dbType \|\| ""\] \|\| databaseDescriptors\[DatabaseType\.MYSQL\]/);
assert.match(registry, /export function hasDescriptor/);

// --- the icons the registry names exist on disk
const icons = [...registry.matchAll(/icon:\s*"([^"]+)"/g)].map((match) => match[1]);
assert.ok(icons.length >= 6, `the brand icons are named (${icons.length})`);
for (const icon of icons) {
    assert.ok(fs.existsSync(path.join(root, "resources", icon)), `${icon} exists`);
}

// --- a type that is not a database refuses politely instead of opening something else
assert.match(registry, /SSH is not a database connection/);

// --- the managers no longer carry a switch of their own
for (const file of ["src/service/connectionManager.ts", "src/service/serviceManager.ts"]) {
    const source = read(file);
    assert.doesNotMatch(source, /switch \(.*dbType\)/, `${file} has no per-type switch left`);
    assert.doesNotMatch(source, /case DatabaseType\./, `${file} has no per-type case left`);
}

console.log(`databaseTypes: ${entries.length} types, one record each, no switches left`);
