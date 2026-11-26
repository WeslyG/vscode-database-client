// SQLite connections run the sqlite3 command line tool, so "install it for me" has to work
// on more than macOS. The old code sent `apt install sqlite` on Debian, where the package is
// sqlite3, and on Windows the button did nothing at all.
const assert = require("assert");
const setup = require("./testSetup.js");

const { sqliteInstallPlan, missingSqliteMessage } = setup.requireTs("src/common/sqliteInstall.ts");

const has = (...commands) => (command) => commands.includes(command);
const none = () => false;

// macOS: Homebrew when it is there, otherwise a pointer at the Xcode tools
assert.deepStrictEqual(sqliteInstallPlan("darwin", has("brew")), { command: "brew install sqlite3" });
assert.ok(sqliteInstallPlan("darwin", none).error.includes("xcode-select"), "macOS without brew should mention the Xcode tools");

// Windows: never silently nothing, and the package names are the real ones
assert.strictEqual(sqliteInstallPlan("win32", has("winget")).command, "winget install --id SQLite.SQLite -e --accept-source-agreements --accept-package-agreements");
assert.strictEqual(sqliteInstallPlan("win32", has("choco")).command, "choco install sqlite -y");
assert.strictEqual(sqliteInstallPlan("win32", has("scoop")).command, "scoop install sqlite");
const windowsBare = sqliteInstallPlan("win32", none);
assert.ok(windowsBare.error && windowsBare.error.includes("sqlite.org"), "Windows without a package manager must say where to download");
assert.ok(!windowsBare.command, "Windows without a package manager has no command to run");

// Linux: each family gets its own package manager and its own package name
assert.strictEqual(sqliteInstallPlan("linux", has("apt")).command, "sudo apt -y install sqlite3");
assert.strictEqual(sqliteInstallPlan("linux", has("dnf")).command, "sudo dnf install -y sqlite");
assert.strictEqual(sqliteInstallPlan("linux", has("yum")).command, "sudo yum -y install sqlite");
assert.strictEqual(sqliteInstallPlan("linux", has("pacman")).command, "sudo pacman -S --noconfirm sqlite");
assert.strictEqual(sqliteInstallPlan("linux", has("zypper")).command, "sudo zypper install -y sqlite3");
assert.strictEqual(sqliteInstallPlan("linux", has("apk")).command, "sudo apk add sqlite");
assert.ok(sqliteInstallPlan("linux", none).error.includes("sqlite.org"), "an unknown distro should get the download link");

// the BSDs
assert.strictEqual(sqliteInstallPlan("freebsd", none).command, "sudo pkg install -y sqlite3");
assert.strictEqual(sqliteInstallPlan("openbsd", none).command, "doas pkg_add sqlite3");
assert.strictEqual(sqliteInstallPlan("netbsd", none).command, "sudo pkgin install sqlite3");

// anything else gets a message naming the platform, never an empty plan
const unknown = sqliteInstallPlan("aix", none);
assert.ok(unknown.error.includes("aix"), "an unsupported platform should be named");
assert.ok(unknown.error.includes("sqlite.org"));

// Debian and Ubuntu call the package sqlite3; `apt install sqlite` is the bug this guards
for (const platform of ["linux", "darwin", "win32", "freebsd", "aix"]) {
    const plan = sqliteInstallPlan(platform, none);
    assert.ok(!/(apt|yum|dnf) .*install .*sqlite$/.test(plan.command || ""), `${platform} must not install a package called "sqlite" on apt`);
}

// the message shown when the tool is missing points at a real way out
const macMessage = missingSqliteMessage("darwin");
assert.ok(macMessage.includes("brew install sqlite3"), "macOS hint should name brew");
assert.ok(macMessage.includes("sqlite3Path"), "the message should mention the setting that overrides it");
assert.ok(missingSqliteMessage("win32").includes("winget"));
assert.ok(missingSqliteMessage("freebsd").includes("pkg install"));
assert.ok(missingSqliteMessage("plan9").includes("package manager"));

console.log("sqliteInstall: every platform gets a real install path or an explicit message");
