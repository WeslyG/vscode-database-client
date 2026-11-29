// The connect form is split across index.vue and the modules beside it: the database catalog,
// the per-type defaults, the connection-string parser and the styles. The UI tests assert on
// the whole surface - "ClickHouse has an icon", "DuckDB is in the picker groups", "the buttons
// are styled" - so they read the pieces together instead of guessing which file holds what.
const fs = require("fs");
const path = require("path");

const files = [
    "index.vue",
    "catalog.js",
    "defaults.js",
    "connectionUrl.js",
    "formSchema.js",
    "connect.css",
    "connect-global.css",
];

function readConnectSource() {
    return files
        .map((name) => path.resolve(__dirname, "../src/vue/connect", name))
        .filter((file) => fs.existsSync(file))
        .map((file) => fs.readFileSync(file, "utf8"))
        .join("\n");
}

/**
 * The picker groups block on its own. Assertions like "DuckDB is in the groups" used to run
 * against the whole form, where the regex could match the dbType switch instead of the array;
 * this returns just the table so the check is about the table.
 */
readConnectSource.groups = () => {
    const source = fs.readFileSync(path.resolve(__dirname, "../src/vue/connect/catalog.js"), "utf8");
    const start = source.indexOf("export const databaseGroups = [");
    const end = source.indexOf("\n];", start);
    return start < 0 || end < 0 ? "" : source.slice(start, end + 3);
};

/**
 * The per-type defaults table. The form used to answer "what does picking Cassandra fill in?"
 * with a case in a switch; the answer is a table entry now.
 */
readConnectSource.defaults = () => {
    const source = fs.readFileSync(path.resolve(__dirname, "../src/vue/connect/defaults.js"), "utf8");
    const start = source.indexOf("export const connectionDefaults = {");
    const end = source.indexOf("\n};", start);
    return start < 0 || end < 0 ? "" : source.slice(start, end + 4);
};

module.exports = readConnectSource;
