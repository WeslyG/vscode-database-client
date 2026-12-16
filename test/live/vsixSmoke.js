// Run only on a locally built VSIX. The host sees the extracted package and
// a standalone test entry point, never testSetup or the checkout's node_modules.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { setTimeout: delay } = require("node:timers/promises");
const { _electron: electron } = require("playwright-core");
const Zip = require("adm-zip");
const { drivers, runtimePackages } = require("../../scripts/package");

async function hostTest() {
    const vscode = require("vscode");
    const fs = require("node:fs");
    const path = require("node:path");
    const extension = vscode.extensions.getExtension("jry.dbclient");
    let result;
    try {
        await extension.activate();
        const commands = await vscode.commands.getCommands(true);
        result = { active: extension.isActive, path: extension.extensionPath,
            registered: commands.includes("dbclient.connection.add") };
    } catch (error) {
        result = { error: String(error) };
    }
    fs.writeFileSync(path.join(__dirname, "result.json"), JSON.stringify(result));
    // Let Playwright own shutdown after reading the report.
    await new Promise(() => {});
}

function unpack(vsix, dir) {
    const zip = new Zip(vsix);
    const target = process.platform + "-" + process.arch;
    assert.ok(zip.readAsText("extension.vsixmanifest").includes('TargetPlatform="' + target + '"'));
    for (const item of zip.getEntries()) {
        assert.doesNotMatch(item.entryName, /(^|\/)(\.superpowers|\.tmp|\.tls|tests?|__tests__|standalone|logs|\.smoke)(\/|$)|\.(vsix|db|pem|key)$/i);
    }
    zip.extractAllTo(dir);
    const extension = path.join(dir, "extension");
    for (const pkg of runtimePackages()) {
        assert.ok(fs.existsSync(path.join(extension, "node_modules", pkg, "package.json")), pkg);
    }
    return extension;
}

function loadDrivers(extension, env) {
    // A fresh Node process loads every external, including native bindings, with no checkout fallback.
    // Drivers can install process-wide exception listeners that swallow load errors.
    // Require a positive completion marker and report failures before those listeners run.
    const output = execFileSync(process.execPath, ["--no-global-search-paths", "-e", `
        const root = process.cwd() + require("node:path").sep;
        try {
            for (const name of process.argv.slice(1)) {
                const resolved = require.resolve(name);
                if (!resolved.startsWith(root)) throw Error(resolved);
                require(name);
            }
            for (const file of Object.keys(require.cache)) {
                if (!file.startsWith(root)) throw Error(file);
            }
            console.log("All packaged drivers loaded");
        } catch (error) {
            require("node:fs").writeSync(2, String(error));
            process.exit(1);
        }`, ...drivers], { cwd: extension, env, stdio: "pipe", encoding: "utf8", timeout: 30000 });
    assert.match(output, /All packaged drivers loaded/);
    console.log("Loaded packaged drivers", drivers.join(", "));
}

function seedProfile(profile) {
    const user = path.join(profile, "User");
    const storage = path.join(user, "globalStorage");
    fs.mkdirSync(storage, { recursive: true });
    fs.writeFileSync(path.join(user, "settings.json"), JSON.stringify({
        "update.mode": "none", "telemetry.telemetryLevel": "off", "extensions.autoCheckUpdates": false,
        "extensions.autoUpdate": false, "workbench.startupEditor": "none", "window.zoomLevel": -2,
    }));
    const dbPath = path.join(profile, "scratch.db");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE smoke AS SELECT 'from-isolated-db' AS origin");
    db.close();
    const state = new DatabaseSync(path.join(storage, "state.vscdb"));
    state.exec("CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
    state.prepare("INSERT INTO ItemTable VALUES (?,?)").run("jry.dbclient", JSON.stringify({
        "dbclient.connections": { smoke: { dbType: "SQLite", dbPath, name: "Smoke SQLite", disable: false } },
    }));
    state.close();
}

async function waitFor(read, label) {
    const deadline = Date.now() + 30000;
    do {
        const value = await read();
        if (value) return value;
        await delay(150);
    } while (Date.now() < deadline);
    throw Error("Timed out waiting for " + label);
}

async function sqlite(win) {
    const frame = selector => waitFor(async () => {
        for (const candidate of win.frames()) {
            if (await candidate.locator(selector).count().catch(() => 0)) return candidate;
        }
    }, selector);
    await win.locator('.activitybar [aria-label*="DB Client"]').first().click();
    const sidebar = await frame('text="Smoke SQLite"');
    await sidebar.getByText("Smoke SQLite", { exact: true }).first().dispatchEvent("contextmenu",
        { button: 2, clientX: 32, clientY: 104 });
    await sidebar.getByText(/open query/i).first().dispatchEvent("click");
    const query = await frame("#query-workspace textarea");
    await query.locator("#query-workspace textarea").evaluate(editor => {
        editor.value = "SELECT 1 AS verified, origin FROM smoke";
        editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await query.locator(".query-workspace__actions button").first().dispatchEvent("click");
    const origin = query.getByText("from-isolated-db", { exact: true }).first();
    await origin.waitFor({ state: "attached" });
    const row = origin.locator("xpath=ancestor::tr[1]");
    // The first cell is the row number. Assert the SQL value in the next cell.
    const sqliteResult = Number(await row.locator("td").nth(1).innerText());
    assert.equal(sqliteResult, 1);
    console.log("Sidebar and SQLite SELECT 1 passed");
}

async function launch(extension, profile, env, mode) {
    seedProfile(profile);
    const test = path.join(profile, "host.js");
    const report = path.join(profile, "result.json");
    fs.writeFileSync(test, "exports.run = " + hostTest.toString());
    const app = await electron.launch({
        executablePath: process.env.VSCODE_EXECUTABLE_PATH, env, cwd: profile,
        args: ["--user-data-dir=" + profile, "--extensions-dir=" + path.join(profile, "extensions"),
            "--extensionDevelopmentPath=" + extension,
            ...(mode === "sqlite" ? [] : ["--extensionTestsPath=" + test]),
            "--skip-welcome", "--skip-release-notes", "--disable-updates", "--disable-telemetry",
            "--disable-extensions", "--disable-workspace-trust", "--disable-gpu", "--locale=en",
            ...(process.platform === "linux" ? ["--ozone-platform=headless"] : [])],
    });
    try {
        const win = await app.firstWindow();
        win.setDefaultTimeout(20000);
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]
            .setBounds({ x: 0, y: 0, width: 1380, height: 930 }));
        if (mode === "sqlite") {
            await sqlite(win);
            return;
        }
        await waitFor(() => fs.existsSync(report) && fs.statSync(report).size, "extension activation");
        const result = JSON.parse(fs.readFileSync(report, "utf8"));
        if (mode === "negative") {
            assert.match(result.error, /cannot find module.*out.*extension/i);
            console.log("Missing activation entry correctly rejected", result.error.split("\n")[0]);
            return;
        }
        assert.equal(result.error, undefined);
        assert.equal(result.path, extension);
        assert.ok(result.active && result.registered, "dbclient.connection.add registered");
        console.log("Active", result.path, "dbclient.connection.add registered");
    } finally {
        await app.close();
        const logs = path.join(profile, "logs");
        const files = fs.readdirSync(logs, { recursive: true }).filter(name => name.endsWith("exthost.log"));
        assert.ok(files.length, "isolated extension host log");
        for (const log of files) {
            const text = fs.readFileSync(path.join(logs, log), "utf8");
            if (mode !== "negative") assert.doesNotMatch(text, /activating extension .*jry\.dbclient.*failed|cannot find module|serialize a BigInt/i);
        }
    }
}

async function main() {
    assert.ok(process.argv[2], "provide the locally built VSIX path");
    const archiveOnly = process.argv[3] === "--archive-only";
    if (!archiveOnly) assert.ok(process.env.VSCODE_EXECUTABLE_PATH, "set VSCODE_EXECUTABLE_PATH to the VS Code executable");
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
        if (/^(VSCODE_|NODE_PATH$|NODE_OPTIONS$|ELECTRON_RUN_AS_NODE$)/i.test(key)) delete env[key];
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbclient-vsix-"));
    try {
        assert.ok(!dir.startsWith(path.resolve(__dirname, "../..") + path.sep), "use a temp dir outside checkout");
        const extension = unpack(process.argv[2], dir);
        const main = path.join(extension, "out", "extension.js");
        assert.ok(fs.statSync(main).size, "extension entry point");
        fs.renameSync(main, main + ".missing");
        assert.throws(() => require.resolve(extension), { code: "MODULE_NOT_FOUND" });
        if (!archiveOnly) await launch(extension, path.join(dir, "negative"), env, "negative");
        fs.renameSync(main + ".missing", main);

        // A missing lazy binding must break driver loading without breaking activation.
        const moduleName = "@duckdb/node-bindings-" + process.platform + "-" + process.arch + "/duckdb.node";
        const binding = path.join(extension, "node_modules", moduleName);
        fs.renameSync(binding, binding + ".missing");
        assert.throws(() => loadDrivers(extension, env), error =>
            error.status === 1 && error.stderr.includes("Cannot find module '" + moduleName + "'"));
        console.log("Missing native binding correctly rejected", moduleName);
        if (!archiveOnly) await launch(extension, path.join(dir, "lazy"), env, "lazy");
        fs.renameSync(binding + ".missing", binding);
        loadDrivers(extension, env);
        if (archiveOnly) return;
        await launch(extension, path.join(dir, "positive"), env, "positive");
        // Test hosts use transient storage. Exercise the seeded profile in a regular development host.
        await launch(extension, path.join(dir, "sqlite"), env, "sqlite");
    } finally {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
