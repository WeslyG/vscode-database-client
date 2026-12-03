// A live check of the struct diff: the statements it generates are executed on a real server.
//
// The comparison itself is unit tested (test/schemaDiff.test.js), but the unit test only proves the
// text looks right. This proves the text is SQL the server accepts: a scratch table is compared
// with the shape it has to become, the generated statements run, and the table is read back.
//
// A suite opts in with `diff: { schema, typeMarker }`:
//   schema      - the argument showColumns/showTables take for this engine
//   typeMarker  - what the changed column's type has to look like in that engine's column listing
//                 (PostgreSQL says "character varying" where the DDL says varchar)
const { requireTs } = require("../testSetup");

const { diffTables } = requireTs("src/service/diff/schemaDiff.ts");
const { wrapByDb } = requireTs("src/common/wrapper.js");

const FROM = "airdb_diff_a";
const EXTRA = "airdb_diff_extra";
const ADDED = "airdb_diff_new";

const query = (connection, sql) => new Promise((resolve, reject) => {
    connection.query(sql, (error, data) => (error ? reject(error) : resolve(data)));
});

const dropAll = async (connection) => {
    for (const table of [FROM, EXTRA, ADDED]) {
        await query(connection, `drop table if exists ${table}`);
    }
};

/** The shapes the diff compares: the same table name on both sides, as two servers would have. */
const shapesOf = (dbType) => ({
    from: [
        {
            label: FROM,
            columns: [
                { label: "id", type: "int", table: FROM },
                { label: "name", type: "varchar(20)", table: FROM },
                { label: "legacy", type: "int", table: FROM },
            ],
        },
        { label: EXTRA, columns: [{ label: "id", type: "int", table: EXTRA }] },
    ],
    to: [
        {
            label: FROM,
            columns: [
                { label: "id", type: "int", table: FROM },
                { label: "name", type: "varchar(50)", table: FROM },
                { label: "mail", type: "varchar(50)", table: FROM },
            ],
        },
        { label: ADDED, columns: [], source: `create table ${ADDED} (id int)` },
    ],
});

/**
 * Steps that create the scratch tables, run the generated diff against the server and read the
 * result back. The suite's cleanup has to drop the three tables.
 */
function structDiffSteps(context) {
    const { dbType, dialect, diff } = context;
    if (!dialect || !diff) {
        return [];
    }
    const wrap = (identifier) => wrapByDb(identifier, dbType);
    let generated = [];

    const listing = async (what) => {
        const sql = what === "tables" ? dialect.showTables(diff.schema) : dialect.showColumns(diff.schema, FROM);
        const rows = await query(context.connection, sql);
        return JSON.stringify(rows);
    };

    return [
        { name: "diff: clean scratch tables", run: () => dropAll(context.connection) },
        {
            name: "diff: create the from table",
            run: async () => {
                await query(context.connection, `create table ${FROM} (id int primary key, name varchar(20), legacy int)`);
                await query(context.connection, `create table ${EXTRA} (id int primary key)`);
            },
        },
        {
            name: "diff: compare",
            run: () => {
                const { from, to } = shapesOf(dbType);
                generated = diffTables(from, to, { dbType, wrap });
                const kinds = generated.map((item) => item.type).sort().join(",");
                if (!generated.length) {
                    throw new Error("the comparison produced no statements");
                }
                return `${generated.length} statements (${kinds})`;
            },
        },
        {
            name: "diff: run the statements",
            run: async () => {
                for (const item of generated) {
                    if (!item.sql.trim()) {
                        throw new Error(`an empty statement of type ${item.type}`);
                    }
                    await query(context.connection, item.sql);
                }
                return `${generated.length} statements accepted by the server`;
            },
        },
        {
            name: "diff: the table now matches",
            run: async () => {
                const columns = await listing("columns");
                if (!columns.includes("mail")) {
                    throw new Error(`the added column is missing: ${columns.slice(0, 160)}`);
                }
                if (columns.includes("legacy")) {
                    throw new Error("the removed column is still there");
                }
                if (diff.typeMarker && !columns.includes(diff.typeMarker)) {
                    throw new Error(`the changed type is not ${diff.typeMarker}: ${columns.slice(0, 160)}`);
                }
                return "mail added, legacy dropped, the type changed";
            },
        },
        {
            name: "diff: the added and removed tables",
            run: async () => {
                const tables = await listing("tables");
                if (!tables.includes(ADDED)) {
                    throw new Error(`the created table is missing: ${tables.slice(0, 160)}`);
                }
                if (tables.includes(EXTRA)) {
                    throw new Error("the dropped table is still there");
                }
                return "the new table exists, the extra one is gone";
            },
        },
        { name: "diff: clean up", run: () => dropAll(context.connection) },
    ];
}

module.exports = { structDiffSteps, DIFF_TABLES: [FROM, EXTRA, ADDED] };
