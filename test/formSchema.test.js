// The connection form used to decide what to show with eighteen v-if branches in the
// template: the database row's label was a nested ternary, "Include Databases" was hidden by
// a four-way != chain, and the SSL switch was a hardcoded array of eleven type names. A type
// missing from that array had no TLS switch and nothing said so -- S3 was in the switch list
// but not in the panel list, so turning TLS on showed no certificate fields.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

const schema = read("src/vue/connect/formSchema.js");
const form = read("src/vue/connect/index.vue");
const catalog = read("src/vue/connect/catalog.js");

// --- the table is the whole rule set, and it names every type the picker offers
const pickerTypes = [...catalog.matchAll(/^\s{2}([A-Za-z0-9]+):\s*\{/gm)].map((match) => match[1]);
assert.ok(pickerTypes.length >= 10, `the picker has types (${pickerTypes.length})`);

const ruleTypes = [...schema.matchAll(/^\s{2}([A-Za-z0-9]+):\s*\{/gm)].map((match) => match[1]);

// --- a rule that names a type the picker does not offer is a typo or a leftover
const unknown = ruleTypes.filter((type) => !pickerTypes.includes(type));
assert.deepStrictEqual(unknown, [], "every rule names a type the picker offers");

// --- the types that need more than the plain form all have a rule; ZooKeeper is the one
// type that is genuinely plain (host, port, no TLS switch), so it uses the defaults
const needsRules = ["MySQL", "PostgreSQL", "SqlServer", "Oracle", "Cassandra", "Redis", "MongoDB",
    "ClickHouse", "TDengine", "Kafka", "RabbitMQ", "S3", "Neo4j", "FTP", "SQLite", "DuckDB", "SSH",
    "ElasticSearch", "Etcd"];
const uncovered = needsRules.filter((type) => !ruleTypes.includes(type));
assert.deepStrictEqual(uncovered, [], "the types with special rows have a rule set");
assert.deepStrictEqual(pickerTypes.filter((type) => !ruleTypes.includes(type)), ["ZooKeeper"],
    "ZooKeeper is the only type on the plain form");

// --- defaults describe the plain SQL shape, so an unlisted type still renders a form
assert.match(schema, /const defaults = \{[\s\S]*?showDatabase: true[\s\S]*?showUsername: true[\s\S]*?showSsh: true[\s\S]*?showSsl: false/);
assert.match(schema, /export function formSchemaFor\(dbType\) \{\s*\n\s*return \{ \.\.\.defaults, \.\.\.\(overrides\[dbType\] \|\| \{\}\) \}/);

// --- the rules that used to be scattered in the template
const rules = {
    "MySQL": "showTimezone: true",
    "Cassandra": "showLocalDataCenter: true",
    "Redis": "showRedisMode: true",
    "MongoDB": "showMongo: true",
    "Oracle": "databaseLabel: \"Service Name\"",
    "FTP": "showDatabase: false",
};
for (const [type, rule] of Object.entries(rules)) {
    const start = schema.indexOf(`${type}: {`);
    assert.ok(start > 0, `${type} has a rule block`);
    const next = schema.indexOf("\n  },", start);
    assert.ok(schema.slice(start, next).includes(rule), `${type} says ${rule}`);
}

// --- TLS is one rule, and every type that has the switch has the panel too
const sslTypes = [];
for (const type of ruleTypes) {
    const start = schema.indexOf(`${type}: {`);
    const next = schema.indexOf("\n  },", start);
    if (schema.slice(start, next).includes("showSsl: true")) {
        sslTypes.push(type);
    }
}
assert.ok(sslTypes.includes("MySQL") && sslTypes.includes("Kafka") && sslTypes.includes("S3"), "the TLS types are listed");
const switchRow = form.match(/v-if="schema\.showSsl"/g) || [];
assert.strictEqual(switchRow.length, 1, "the switch follows the rule");
assert.match(form, /<SSL :connectionOption="connectionOption" v-if="connectionOption\.useSSL && schema\.showSsl" \/>/,
    "the certificate panel follows the same rule, so S3 is not left without one");

// --- the template no longer compares the type for these rows
for (const gone of [
    "connectionOption.dbType == 'Cassandra'",
    "connectionOption.dbType != 'Redis' && connectionOption.dbType != 'Cassandra'",
    "connectionOption.dbType != 'SSH' && connectionOption.dbType != 'SQLite'",
    "connectionOption.dbType === 'MongoDB'",
]) {
    assert.ok(!form.includes(gone), `the template no longer branches on ${gone}`);
}
assert.ok(!/\[\s*'MySQL',\s*'TDengine'/.test(form), "the hardcoded TLS array is gone");

console.log(`formSchema: ${ruleTypes.length} rule sets, ${sslTypes.length} with TLS`);
