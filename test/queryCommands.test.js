// The query commands: what they pass on, and the one place they normalise.
//
// The table is mostly forwarding - run this node's query, open that node's editor. Two entries make
// a decision: runQuery accepts a nullish SQL (it reads the editor itself, but the command signature
// only admits a string) and switch either opens a query on a node or an empty untitled editor.
const assert = require("assert");
const path = require("path");
const { requireTs, root } = require("./testSetup");
const vscode = require("vscode");

const calls = { queries: [], opened: [] };
const completed = Promise.resolve();

const stub = (relativePath, exports) => {
    const file = require.resolve(path.join(root, relativePath));
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
stub("src/model/es/model/esConnectionNode.ts", { EsConnectionNode: class {} });
stub("src/model/es/model/esIndexNode.ts", { ESIndexNode: class {} });
stub("src/model/query/queryGroup.ts", { QueryGroup: class {} });
stub("src/model/query/queryNode.ts", { QueryNode: class {} });
stub("src/model/database/connectionNode.ts", { ConnectionNode: class {} });
stub("src/model/database/schemaNode.ts", { SchemaNode: class {} });
stub("src/service/connectionManager.ts", {
    ConnectionManager: {
        tryGetConnection: () => ({ dbType: "MySQL", name: "the-connection" }),
    },
});
stub("src/service/queryUnit.ts", {
    QueryUnit: {
        runQuery: (sql, connection, options) => {
            calls.queries.push({ sql, connection, options });
            return completed;
        },
    },
});
vscode.workspace.openTextDocument = async (options) => ({ options });
vscode.window.showTextDocument = async (document) => {
    calls.opened.push(document);
};

const { queryCommands } = requireTs("src/commands/query.ts");
const commands = queryCommands();

async function main() {
    // --- runQuery passes the SQL it was given, and null for anything that is not a string
    {
        calls.queries.length = 0;
        assert.strictEqual(commands["dbclient.runQuery"]("select 1"), completed);
        assert.deepStrictEqual(calls.queries[0].sql, "select 1");
        assert.deepStrictEqual(calls.queries[0].connection, { dbType: "MySQL", name: "the-connection" });
        for (const notSql of [undefined, null, 42]) {
            calls.queries.length = 0;
            commands["dbclient.runQuery"](notSql);
            assert.strictEqual(calls.queries[0].sql, null, `${String(notSql)} is passed as null, not as itself`);
        }
    }

    // --- run all, and a code lens, keep their options
    {
        calls.queries.length = 0;
        assert.strictEqual(commands["dbclient.runAllQuery"](), completed);
        assert.deepStrictEqual(calls.queries[0].options, { runAll: true });
        assert.strictEqual(commands["dbclient.codeLens.run"]("select 2"), completed);
        assert.strictEqual(calls.queries[1].sql, "select 2");
        assert.deepStrictEqual(calls.queries[1].options, { split: true, recordHistory: true });
    }

    // --- switch opens a query on the node, or an empty editor without one
    {
        let openedOnNode = 0;
        await commands["dbclient.query.switch"]({ newQuery: async () => openedOnNode++ });
        assert.strictEqual(openedOnNode, 1, "a node opens its own query");

        calls.opened.length = 0;
        await commands["dbclient.query.switch"](undefined);
        assert.strictEqual(calls.opened.length, 1, "without a node an untitled editor opens");
        assert.strictEqual(calls.opened[0].options.language, "sql");
    }

    // --- the saved query nodes forward to themselves
    {
        const seen = [];
        assert.strictEqual(commands["dbclient.query.run"]({ run() { seen.push("run"); return completed; } }), completed);
        commands["dbclient.query.open"]({ open: () => seen.push("open") });
        commands["dbclient.query.add"]({ add: () => seen.push("add") });
        commands["dbclient.query.rename"]({ rename: () => seen.push("rename") });
        assert.deepStrictEqual(seen, ["run", "open", "add", "rename"]);
    }

    console.log("queryCommands: runQuery normalisation, run all and code lens options, switch, saved queries");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
