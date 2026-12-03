// The connection commands: the ones that do more than forward a click.
//
// Most of the table is one line per command - refresh, add, edit, open, delete - and the coverage
// test already says every contributed command has an entry. Two entries make a decision: refresh
// asks the node for its children or clears the whole cache, and the sort command builds a menu with
// the current order marked. Those are what this exercises, with the tree and the cache stubbed.
const assert = require("assert");
const path = require("path");
const { requireTs, root } = require("./testSetup");
const vscode = require("vscode");

const calls = { refreshed: [], cleared: 0, sortModes: [], picked: undefined, getChildren: [] };

const stub = (relativePath, exports) => {
    const file = require.resolve(path.join(root, relativePath));
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
stub("src/provider/treeDataProvider.ts", {
    DbTreeDataProvider: {
        sortMode: () => "name",
        setSortMode: async (mode) => {
            calls.sortModes.push(mode);
        },
        refresh: (node) => {
            calls.refreshed.push(node);
        },
    },
});
stub("src/service/common/databaseCache.ts", {
    DatabaseCache: {
        clearCache: () => {
            calls.cleared++;
        },
    },
});
stub("src/model/database/connectionNode.ts", { ConnectionNode: class {} });
stub("src/model/database/schemaNode.ts", { SchemaNode: class {} });
stub("src/model/interface/copyAble.ts", { CopyAble: class {} });
stub("src/model/interface/node.ts", { Node: class {} });
stub("src/provider/history/historyNode.ts", { HistoryNode: class {} });

const { connectionCommands } = requireTs("src/commands/connection.ts");

const serviceManager = {
    historyService: { recordHistory: () => calls.refreshed.push("history"), showHistory: () => {} },
    settingService: { open: () => {} },
    statusService: { show: () => {} },
    connectService: { openConnect: () => {}, openConfig: () => {} },
    provider: { activeDb: () => {} },
};
const commands = connectionCommands({ serviceManager, context: {} });

const pick = (value) => {
    vscode.window.showQuickPick = async (items) => {
        calls.picked = items;
        return value === undefined ? undefined : items.find((item) => item.mode === value);
    };
};

async function main() {
    // --- refresh: a node refreshes itself, the root clears the cache
    {
        calls.refreshed.length = 0;
        calls.cleared = 0;
        const node = {
            getChildren: async (force) => {
                calls.getChildren.push(force);
                return [];
            },
        };
        await commands["dbclient.refresh"](node);
        assert.deepStrictEqual(calls.getChildren, [true], "the node is asked for its children again");
        assert.deepStrictEqual(calls.refreshed, [node], "and the tree is told to redraw it");
        assert.strictEqual(calls.cleared, 0);

        await commands["dbclient.refresh"](undefined);
        assert.strictEqual(calls.cleared, 1, "without a node the whole cache goes");
        assert.deepStrictEqual(calls.refreshed, [node, undefined]);
    }

    // --- the sort menu marks the current order and applies the picked one
    {
        calls.sortModes.length = 0;
        pick("type");
        await commands["dbclient.tree.sort"]();
        assert.strictEqual(calls.picked.length, 3, "name, type and recency");
        assert.deepStrictEqual(calls.picked.map((item) => item.mode), ["name", "type", "recent"]);
        assert.strictEqual(calls.picked.filter((item) => item.picked).length, 1, "exactly one order is current");
        assert.strictEqual(calls.picked.find((item) => item.picked).mode, "name");
        assert.deepStrictEqual(calls.sortModes, ["type"], "the picked order is stored");
    }

    // --- dismissing the menu changes nothing
    {
        calls.sortModes.length = 0;
        pick(undefined);
        await commands["dbclient.tree.sort"]();
        assert.deepStrictEqual(calls.sortModes, [], "no pick, no change");
    }

    // --- the plain forwarding entries still reach their target
    {
        calls.refreshed.length = 0;
        const copied = [];
        commands["dbclient.name.copy"]({ copyName: () => copied.push("name") });
        commands["dbclient.host.copy"]({ copyName: () => copied.push("host") });
        assert.deepStrictEqual(copied, ["name", "host"]);
        let opened = 0;
        commands["dbclient.connection.open"]({ provider: { openConnection: () => opened++ } });
        assert.strictEqual(opened, 1, "open forwards to the provider");
    }

    console.log("connectionCommands: refresh with and without a node, the sort menu, forwarding entries");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
