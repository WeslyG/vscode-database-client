// Long operations: export, dump, import. They used to run their own notifications, had no stop,
// passed the password through a shell, and left half-written files that looked complete.
const assert = require("assert");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { requireTs, vscodeStub, root } = require("./testSetup");

const channel = { lines: [], appendLine(line) { this.lines.push(line); }, show() {}, dispose() {} };
vscodeStub.window.createOutputChannel = () => channel;
vscodeStub.workspace.getConfiguration = () => ({ get: (key, fallback) => (key === "logLevel" ? "debug" : fallback), update: async () => undefined });
requireTs("src/provider/treeDataProvider.ts"); // node.ts sits in a module cycle, load it as the extension does
const { Global } = requireTs("src/common/global.ts");
Global.context = { globalState: { get: () => undefined, update: async () => undefined }, workspaceState: { get: () => undefined, update: async () => undefined }, extensionUri: { fsPath: "/tmp" }, subscriptions: [], globalStorageUri: { fsPath: "/tmp/x" } };

const { ExportService } = requireTs("src/service/export/exportService.ts");
const { ExportType } = requireTs("src/service/export/exportContext.ts");
const { TempFiles } = requireTs("src/common/tempFiles.ts");
const { describeQueryError } = requireTs("src/common/errorHints.ts");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const tmpFile = (name) => path.join(os.tmpdir(), `dsh-test-${process.pid}-${name}`);

function assertPrivateFile(file) {
    if (process.platform !== "win32") {
        assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600, "only this user may read it");
        return;
    }

    const inspection = `
        $ErrorActionPreference = 'Stop'
        $acl = [IO.File]::GetAccessControl($env:DBCLIENT_TEST_SECRET_FILE)
        $sidType = [Security.Principal.SecurityIdentifier]
        $allowedSids = @($acl.GetAccessRules($true, $true, $sidType) |
            Where-Object { $_.AccessControlType -eq 'Allow' } |
            ForEach-Object { $_.IdentityReference.Value } | Sort-Object -Unique)
        @{
            protected = $acl.AreAccessRulesProtected
            allowedSids = $allowedSids
            userSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        } | ConvertTo-Json -Compress
    `;
    const { protected: protectedAcl, allowedSids, userSid } = JSON.parse(execFileSync("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-Command", inspection,
    ], {
        encoding: "utf8",
        env: { ...process.env, DBCLIENT_TEST_SECRET_FILE: file },
        windowsHide: true,
    }));
    assert.strictEqual(protectedAcl, true, "the file does not inherit access rules");
    assert.deepStrictEqual(allowedSids, [userSid], "only this user has access to the file");
}

(async () => {
    // --- a secret is private on the current platform and goes away
    {
        const content = "password=sécret\n";
        const file = TempFiles.write("test", content);
        try {
            assertPrivateFile(file);
            assert.strictEqual(fs.readFileSync(file, "utf8"), content);
        } finally {
            TempFiles.remove(file);
        }
        assert.strictEqual(fs.existsSync(file), false, "and it is removed");
        TempFiles.remove(file); // removing twice is not an error
        assert.strictEqual(TempFiles.optionValue('a"b\\c'), '"a\\"b\\\\c"', "option values are quoted and escaped");
    }

    // --- the CSV writer streams rows and can be stopped between them
    {
        const service = new ExportService();
        const file = tmpFile("rows.csv");
        const rows = [{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }];
        const messages = [];
        await service.writeText(file, rows, () => false, { report: (message) => messages.push(message) }, (row) => `${row.id},${row.name}`);
        assert.strictEqual(fs.readFileSync(file, "utf8"), "1,a\n2,b\n3,c\n", "one line per row");
        fs.unlinkSync(file);
    }
    {
        const service = new ExportService();
        const file = tmpFile("cancelled.csv");
        let seen = 0;
        const rows = Array.from({ length: 1000 }, (_, index) => ({ id: index }));
        // the stop is pressed after the first rows: the writer must stop, not finish the file
        await assert.rejects(
            () => service.writeText(file, rows, () => ++seen > 3, { report: () => undefined }, (row) => String(row.id)),
            /Cancelled by the user/,
            "a stop in the middle is a rejection, not a silently short file",
        );
        const written = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).length;
        assert.ok(written < rows.length, `the writer stopped early (${written} of ${rows.length} rows)`);
        fs.unlinkSync(file);
    }

    // --- JSON is still one document, and mongo's ObjectID wrapper is dropped
    {
        const service = new ExportService();
        const file = tmpFile("rows.json");
        await service.writeText(file, [{ id: 1, when: "ObjectID(\"x\")" }], () => false, { report: () => undefined }, null, true);
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        assert.deepStrictEqual(parsed, [{ id: 1 }], "a mongo ObjectID string is not exported as a value");
        fs.unlinkSync(file);
    }

    // --- export: shared progress, a bounded query, a removed partial file
    {
        const source = read("src/service/export/exportService.ts");
        assert.match(source, /Progress\.run\(/, "export uses the shared notification");
        assert.match(source, /cancellable: true/, "and it can be stopped");
        assert.match(source, /QueryRunner\.run<ExportRows>\(connection, context\.sql/, "the data query goes through the runner, with its bound");
        assert.match(source, /QueryRunner\.cancel\(connectionKey\)/, "stopping the export stops the query");
        assert.match(source, /removePartialFile/, "a cancelled export removes what it wrote");
        assert.match(source, /Console\.reportError\(error, 'Export failed'\)/, "a failure goes to the error window");
        assert.match(source, /did not return rows to export/, "a statement without rows says so");
        assert.doesNotMatch(source, /withProgress/, "the hand-rolled notification is gone");
        assert.doesNotMatch(source, /exportData\(/, "and so is the path that resolved before writing");
    }

    // --- dump: no password on the command line, no shell, real stop, partial file removed
    {
        const source = read("src/service/dump/mysqlDumpService.ts");
        assert.match(source, /Progress\.run\(/, "the dump shows the shared notification");
        assert.match(source, /--defaults-extra-file=/, "the password goes into an option file");
        assert.doesNotMatch(source, /-p\$\{node\.password\}/, "and not onto the command line");
        assert.doesNotMatch(source, /Util\.execute\(/, "nothing goes through a shell any more");
        assert.match(source, /spawn\("mysqldump", args/, "the arguments are a list, not a string");
        assert.match(source, /onCancel: \(\) => child\?\.kill\("SIGTERM"\)/, "the child process is what Stop stops");
        assert.match(source, /removeFile\(folderPath\.fsPath\)/, "a stopped dump removes its half file");
        assert.match(source, /Console\.reportError\(error, "Backup failed"\)/, "a failed dump goes to the window");
    }
    {
        const source = read("src/service/dump/dumpService.ts");
        assert.match(source, /Progress\.run\(/, "the in-process dump uses the shared notification too");
        assert.match(source, /Console\.reportError\(error, 'Backup failed'\)/, "and reports its failure in the window");
        assert.doesNotMatch(source, /Util\.process\(/, "the old helper is gone from the dump path");
    }

    // --- import: shared progress, real stop, no password in a shell
    {
        const base = read("src/service/import/importService.ts");
        assert.match(base, /Progress\.run\(/, "import uses the shared notification");
        assert.match(base, /cancellable: true/, "and it can be stopped");
        assert.match(base, /QueryRunner\.cancel\(importSessionId\)/, "stopping drops the import session");
        assert.match(base, /Console\.reportError\(error, "Import failed"\)/, "a failure goes to the window");
        assert.doesNotMatch(base, /Util\.process\(/, "the old helper is gone");

        const mysql = read("src/service/import/mysqlImportService.ts");
        assert.match(mysql, /--defaults-extra-file=/, "mysql reads the password from an option file");
        assert.doesNotMatch(mysql, /-p\$\{node\.password\}/, "not from the command line");
        assert.match(mysql, /spawn\("mysql", args/, "execFile-style arguments, no shell");
        assert.match(mysql, /onCancel: \(\) => child\?\.kill\("SIGTERM"\)/, "Stop kills the client");
        assert.match(mysql, /TempFiles\.remove\(defaultsFile\)/, "the option file is removed afterwards");

        const pg = read("src/service/import/postgresqlImportService.ts");
        assert.match(pg, /PGPASSFILE: passwordFile/, "psql reads the password from a password file");
        assert.doesNotMatch(pg, /PGPASSWORD=/, "PGPASSWORD in a shell string is gone");
        assert.match(pg, /spawn\("psql", args/, "execFile-style arguments, no shell");
        assert.match(pg, /onCancel: \(\) => child\?\.kill\("SIGTERM"\)/, "Stop kills the client");
        assert.match(pg, /TempFiles\.remove\(passwordFile\)/, "the password file is removed afterwards");
    }

    // --- a dump streams its rows: a callback query collects them and emits nothing
    {
        const { EventEmitter } = require("events");
        const { MysqlConnection } = requireTs("src/service/connect/mysqlConnection.ts");
        const { IConnection } = requireTs("src/service/connect/connection.ts");
        const calls = [];
        const connection = Object.create(MysqlConnection.prototype);
        connection.con = {
            query: (...args) => {
                calls.push(args);
                return new EventEmitter();
            },
        };
        const stream = connection.streamQuery("select * from items");
        assert.ok(stream instanceof EventEmitter, "streamQuery returns the driver's emitter");
        assert.strictEqual(calls.length, 1);
        assert.deepStrictEqual(calls[0], ["select * from items"], "and it passes no callback, which is what silences the per-row events");
        assert.strictEqual(Object.create(IConnection.prototype).streamQuery("select 1"), undefined, "a driver that cannot stream says so");

        const dataDump = read("src/service/dump/mysql/getDataDump.ts");
        assert.match(dataDump, /connection\.streamQuery\(statement\) \?\? connection\.query\(statement\)/, "the dump asks for a stream first");
        assert.match(dataDump, /query\.on\('error', reject\)/, "and a failing SELECT rejects instead of hanging");
    }

    // --- the tree names what it is loading, and says it in the log
    {
        const source = read("src/provider/treeDataProvider.ts");
        assert.match(source, /did not answer within/, "the hint says how long, not just 'time out'");
        assert.match(source, /Console\.info\(`tree: \$\{label \|\| "a branch"\} did not answer/, "and the branch is named in the log, at info level: a slow branch is not a failure");
        assert.match(source, /Loading \{0\}…/, "a slow branch shows what it is loading");
        assert.match(source, /Promise\.race\(\[load, tooSlow\]\)/, "the notification cannot outlive the wait");
        assert.match(source, /load\.then\(\(\) => this\.reload\(element\)\)/, "a late answer is not thrown away");
    }

    // --- "the session is gone" says what to do, in the driver's own words underneath
    {
        const lost = describeQueryError(new Error("Connection lost: The server closed the connection"), { host: "db", port: 3306 });
        assert.match(lost, /connection to db:3306 was lost/, "the endpoint is named");
        assert.match(lost, /run the statement again to reconnect/, "and the way out is named");
        assert.match(lost, /\(Connection lost: The server closed the connection\)/, "the driver's sentence stays");
        assert.match(describeQueryError(new Error("read ECONNRESET")), /socket was reset/);
        assert.match(describeQueryError(new Error("MongoTopologyClosedError: Topology is closed")), /no server in the cluster answered/);
        assert.match(describeQueryError(new Error("Connection to x interrupted due to server monitor timeout")), /stopped answering/);
        const syntax = "You have an error in your SQL syntax near 'slect'";
        assert.strictEqual(describeQueryError(new Error(syntax)), syntax, "a wrong statement is not called a lost connection");
    }

    console.log("longOperations: export, dump and import share one progress, can be stopped, and keep the password off the command line");
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
