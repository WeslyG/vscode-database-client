// The query-workspace page: what it does with each message its webview sends.
//
// This page is an entry point ("open the query in a workspace tab"), and its behaviour lives in one
// event handler that can only be reached by opening a webview. The dependencies are stubbed here -
// the panel factory, the query runner, the paging service, the exporter - so the wiring itself can
// be checked without an editor.
const assert = require("assert");
const path = require("path");
const { requireTs, root } = require("./testSetup");

const stub = (relativePath, exports) => {
    const file = require.resolve(path.join(root, relativePath));
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

const calls = { panels: [], queries: [], built: [], executed: [], exports: [], copies: [], configs: [] };

stub("src/model/interface/node.ts", { Node: class Node {} });
stub("src/common/viewManager.ts", {
    ViewManager: {
        createWebviewPanel: async (option) => {
            calls.panels.push(option);
        },
    },
});
stub("src/service/queryUnit.ts", {
    QueryUnit: {
        runQuery: async (sql, connection, options) => {
            calls.queries.push({ sql, connection, options });
        },
    },
});
stub("src/service/serviceManager.ts", {
    ServiceManager: {
        getPageService: () => ({
            build: (sql, pageNum, pageSize) => {
                calls.built.push({ sql, pageNum, pageSize });
                return `${sql} LIMIT ${pageSize} OFFSET ${pageNum * pageSize}`;
            },
        }),
    },
});
class FakeExportService {
    async export(options) {
        calls.exports.push(options);
    }
}
stub("src/service/export/exportService.ts", { ExportService: FakeExportService });
stub("src/common/util.ts", { Util: { copyToBoard: (value) => calls.copies.push(value) } });
stub("src/common/global.ts", {
    Global: {
        getExtPath: (...parts) => parts.join("/"),
        updateConfig: (key, value) => calls.configs.push({ key, value }),
    },
});

const { QueryWorkspacePage } = requireTs("src/service/result/queryWorkspace.ts");
const { ConfigKey, MessageType } = requireTs("src/common/constants.ts");

const connection = (extra = {}) => ({
    dbType: "MySQL",
    getConnectId: ({ withSchema }) => (withSchema ? "mysql:user@host:3306/shop" : "mysql:host"),
    execute: async (sql) => {
        calls.executed.push(sql);
        return [{ id: 1 }];
    },
    ...extra,
});

const fakeHandler = () => {
    const handlers = {};
    const emitted = [];
    const handler = {
        on(type, callback) {
            handlers[type] = callback;
            return handler;
        },
        emit(type, payload) {
            emitted.push({ type, payload });
        },
        handlers,
        emitted,
    };
    return handler;
};

async function main() {
    let viewId;
    // --- opening the page: one panel, named after the connection
    {
        calls.panels.length = 0;
        await QueryWorkspacePage.open(connection(), "select 1");
        assert.strictEqual(calls.panels.length, 1);
        const panel = calls.panels[0];
        assert.strictEqual(panel.path, "queryWorkspace");
        assert.strictEqual(panel.singlePage, true);
        assert.strictEqual(panel.splitView, false);
        assert.strictEqual(panel.title, "Query");
        viewId = panel.type;
        assert.match(viewId, /^QueryWorkspace:[a-f0-9]{64}$/);
        assert.strictEqual(typeof panel.eventHandler, "function");
    }

    const selected = connection();
    const openPage = async (initialSql, message) => {
        calls.panels.length = 0;
        await QueryWorkspacePage.open(selected, initialSql, message);
        const handler = fakeHandler();
        calls.panels[0].eventHandler(handler);
        return handler;
    };

    const page = async sql => {
        const handler = await openPage("", { type: MessageType.DATA, content: { sql } });
        handler.handlers.init();
        handler.resultId = handler.emitted.pop().payload.resultId;
        assert.ok(handler.resultId);
        return handler;
    };

    // --- init without a message runs the statement the page was opened with
    {
        const handler = await openPage("select 1", undefined);
        handler.handlers["init"]();
        assert.deepStrictEqual(handler.emitted[0], {
            type: MessageType.RUN,
            payload: { sql: "select 1", dbType: "MySQL", viewId },
        });
    }

    // --- init with a message re-emits it, stamped with the connection and the view
    {
        const handler = await openPage("", { type: MessageType.DATA, content: { sql: "select 2", data: [] } });
        handler.handlers["init"]();
        assert.deepStrictEqual(handler.emitted[0], {
            type: MessageType.DATA,
            payload: { resultId: handler.emitted[0].payload.resultId, sql: "select 2", data: [], dbType: "MySQL", viewId },
        });
    }

    // --- execute runs the statement in the workspace, with history
    {
        calls.queries.length = 0;
        const handler = await openPage("", undefined);
        handler.handlers["execute"]({ sql: "select 3" });
        assert.strictEqual(calls.queries.length, 1);
        assert.strictEqual(calls.queries[0].sql, "select 3");
        assert.strictEqual(calls.queries[0].connection, selected);
        assert.deepStrictEqual(calls.queries[0].options, {
            viewId,
            split: false,
            recordHistory: true,
            viewMode: "workspace",
        });
    }

    // --- next pages the same statement and answers with the page
    {
        calls.built.length = 0;
        calls.executed.length = 0;
        const handler = await page("select * from t");
        await handler.handlers["next"]({ resultId: handler.resultId, sql: "select * from t", pageNum: 2, pageSize: 100 });
        assert.deepStrictEqual(calls.built[0], { sql: "select * from t", pageNum: 2, pageSize: 100 });
        assert.deepStrictEqual(calls.executed, ["select * from t LIMIT 100 OFFSET 200"]);
        const emitted = handler.emitted[0];
        assert.strictEqual(emitted.type, MessageType.NEXT_PAGE);
        assert.strictEqual(emitted.payload.sql, "select * from t LIMIT 100 OFFSET 200");
        assert.deepStrictEqual(emitted.payload.data, [{ id: 1 }]);
        assert.strictEqual(typeof emitted.payload.costTime, "number");
    }

    // Paged DuckDB results also cross the JSON boundary.
    {
        const date = new Date(0);
        const bytes = Buffer.from([1, 2]);
        const rows = [{ id: 9007199254740993n, data: { nested: [1n, null] }, date, bytes }];
        await QueryWorkspacePage.open(connection({ dbType: "DuckDB", execute: async () => rows }), "",
            { type: MessageType.DATA, content: { sql: "select * from t" } });
        const handler = fakeHandler();
        calls.panels.at(-1).eventHandler(handler);
        handler.handlers.init();
        await handler.handlers.next({ resultId: handler.emitted.pop().payload.resultId, sql: "select * from t", pageNum: 1, pageSize: 10 });
        assert.strictEqual(handler.emitted[0].type, MessageType.NEXT_PAGE);
        const [value] = handler.emitted[0].payload.data;
        assert.deepStrictEqual(value, { id: "9007199254740993", data: { nested: ["1", null] }, date, bytes });
        assert.strictEqual(value.date, date);
        assert.strictEqual(value.bytes, bytes);
        assert.strictEqual(rows[0].id, 9007199254740993n);
    }

    // The webview interpolates the original text, including entities.
    {
        const handler = await page("select 1");
        const message = "<b>literal</b> & &lt;";
        const execute = selected.execute;
        selected.execute = async () => { throw new Error(message); };
        await handler.handlers.next({ resultId: handler.resultId, sql: "select 1", pageNum: 2, pageSize: 5 });
        assert.equal(handler.emitted[0].type, MessageType.ERROR);
        assert.equal(handler.emitted[0].payload.message, message);
        selected.execute = execute;
    }

    // --- a page size change is remembered in the settings
    {
        calls.configs.length = 0;
        const handler = await openPage("", undefined);
        handler.handlers["changePageSize"](500);
        assert.deepStrictEqual(calls.configs, [{ key: ConfigKey.DEFAULT_LIMIT, value: 500 }]);
    }

    // --- copy, and export with the connection attached
    {
        calls.copies.length = 0;
        calls.exports.length = 0;
        const handler = await page("select 1");
        handler.handlers["copy"]("some value");
        assert.deepStrictEqual(calls.copies, ["some value"]);

        const option = { sql: "select 1", type: "csv", path: "/tmp/out.csv" };
        await handler.handlers["export"]({ resultId: handler.resultId, option });
        assert.strictEqual(calls.exports.length, 1);
        assert.strictEqual(calls.exports[0].type, "csv");
        assert.strictEqual(calls.exports[0].dbOption, selected);
        assert.strictEqual(handler.emitted[0].type, "EXPORT_DONE");
    }

    console.log("queryWorkspacePage: panel, init with and without a message, execute, next, page size, copy, export");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
