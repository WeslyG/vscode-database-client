// Build a local, platform-specific VSIX from the production build.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const manifest = require("../package.json");
const externals = require("../webpack.config")[0].externals;
const drivers = Object.keys(externals).filter(name => Object.hasOwn(manifest.dependencies, name));

// Resolve nested and hoisted packages as installed by npm ci. VSCE follows npm's
// production tree, which would also ship every package already bundled by webpack.
function runtimePackages() {
    const visited = new Set();
    const runtime = new Set();
    function visit(from, name, optional) {
        if (name === "typescript" || name.startsWith("@types/")) return; // TDengine build tools
        const roots = require("node:module").createRequire(path.resolve(from, "package.json")).resolve.paths(name + "/package.json");
        const dir = roots.find(root => root.startsWith(path.resolve("node_modules")) &&
            fs.existsSync(path.join(root, name, "package.json")));
        if (!dir && optional) return;
        if (!dir) throw new Error("Missing runtime package " + name + " for " + from);
        const pkg = path.join(dir, name);
        if (visited.has(pkg)) return;
        visited.add(pkg);
        runtime.add(path.relative("node_modules", pkg).split(path.sep).join("/"));
        const { dependencies, optionalDependencies, peerDependencies, peerDependenciesMeta } =
            JSON.parse(fs.readFileSync(path.join(pkg, "package.json"), "utf8"));
        for (const child of Object.keys({ ...dependencies, ...optionalDependencies, ...peerDependencies })) {
            visit(pkg, child, optionalDependencies?.[child] || peerDependenciesMeta?.[child]?.optional);
        }
    }
    for (const driver of drivers) visit(".", driver);
    return runtime;
}

function pack() {
    const target = process.platform + "-" + process.arch;
    require.resolve("@duckdb/node-bindings-" + target + "/duckdb.node");
    const runtime = runtimePackages();
    const ignore = [fs.readFileSync(".vscodeignore", "utf8")];
    const folders = new Set(["out", "resources", "syntaxes", "l10n", "node_modules"]);
    for (const entry of fs.readdirSync(".", { withFileTypes: true })) {
        if (entry.isDirectory() && !folders.has(entry.name)) ignore.push(entry.name + "/**");
    }
    // VSCE negations override *all* excludes, including tests. Exclude unwanted
    // package directories directly instead of re-including every driver file.
    const top = new Set([...runtime].map(name => name.split("/")[0]));
    ignore.push("node_modules/!(" + [...top].join("|") + ")/**");
    for (const name of Object.keys(require("../package-lock.json").packages)) {
        const pkg = name.slice("node_modules/".length);
        if (top.has(pkg.split("/")[0]) && !runtime.has(pkg)) ignore.push(name + "/**");
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dbclient-package-"));
    try {
        const file = path.join(tmp, ".vscodeignore");
        fs.writeFileSync(file, ignore.join("\n"));
        execFileSync(process.execPath, [require.resolve("@vscode/vsce/vsce"), "package",
            "--target", target, "--out", manifest.name + "-" + manifest.version + ".vsix",
            "--ignoreFile", file, "--allow-missing-repository", "--no-rewrite-relative-links"], { stdio: "inherit" });
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

if (require.main === module) pack();
module.exports = { drivers, runtimePackages };
