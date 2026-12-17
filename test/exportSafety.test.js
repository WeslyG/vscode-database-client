const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { requireTs, vscodeStub } = require("./testSetup");
requireTs("src/provider/treeDataProvider.ts");
const { ExportService } = requireTs("src/service/export/exportService.ts");
const { QueryRunner } = requireTs("src/service/connect/queryRunner.ts");
const { ConnectionManager } = requireTs("src/service/connectionManager.ts");
const { Console } = requireTs("src/common/Console.ts");
const { Progress } = requireTs("src/common/progress.ts");

for (const scenario of ["connection", "disk", "rename", "cancel", "success"]) {
    test("Export over an existing file, " + scenario, async t => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbclient-export-"));
        const file = path.join(dir, "rows.json");
        t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
        fs.writeFileSync(file, "existing");
        vscodeStub.window.showSaveDialog = async () => ({ fsPath: file });
        const errors = t.mock.method(Console, "reportError", () => {});
        const notices = t.mock.method(vscodeStub.window, "showInformationMessage", async () => {});
        t.mock.method(ConnectionManager, "getConnection", async () => {
            if (scenario === "connection") throw Error("offline");
            return {};
        });
        const big = 9007199254740993n;
        t.mock.method(QueryRunner, "run", async () => ({ rows: [{ id: big, nested: [big] }] }));
        let cancel;
        t.mock.method(Progress, "run", (_title, run, options) => {
            cancel = options.onCancel;
            return run({ report() {} });
        });
        const create = fs.createWriteStream;
        const events = [];
        t.mock.method(fs, "createWriteStream", (name, options) => {
            const writer = create(name, { ...options, fs: {
                open: fs.open, write: fs.write, writev: fs.writev,
                close: (...args) => setImmediate(() => fs.close(...args)),
            } });
            if (scenario === "disk") writer._write = (_chunk, _enc, done) => done(Error("ENOSPC"));
            writer.on("finish", () => { if (scenario === "cancel") cancel(); });
            writer.on("close", () => events.push("closed"));
            return writer;
        });
        if (scenario === "rename") t.mock.method(fs, "renameSync", () => { throw Error("locked"); });
        await new ExportService().export({ type: "json", sql: "select 1", dbOption: { dbType: "DuckDB" } });
        if (scenario === "success") {
            assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), [{ id: String(big), nested: [String(big)] }]);
        } else assert.equal(fs.readFileSync(file, "utf8"), "existing");
        assert.deepEqual(events, scenario === "connection" ? [] : ["closed"]);
        assert.deepEqual(fs.readdirSync(dir), ["rows.json"]);
        assert.equal(errors.mock.callCount(), Number(["connection", "rename", "disk"].includes(scenario)));
        assert.equal(notices.mock.callCount(), 1 - errors.mock.callCount());
    });
}
