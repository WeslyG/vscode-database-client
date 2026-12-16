const fs = require("node:fs");
const path = require("node:path");
const { build } = require("esbuild");
const { drivers, optional, runtimeManifest } = require("./standalone/scripts/extension-runtime.cjs");

// Only standalone uses this entry. Keep the webpack VSIX output untouched.
async function buildExtension() {
    const out = path.join(__dirname, "standalone", "out");
    const { metafile } = await build({
        absWorkingDir: __dirname,
        entryPoints: ["./src/extension.ts"],
        format: "cjs",
        bundle: true,
        outfile: path.join(out, "extension.js"),
        platform: "node",
        logLevel: "error",
        metafile: true,
        external: ["vscode", ...drivers, ...optional]
    });

    const imports = Object.values(metafile.outputs).flatMap(output => output.imports)
        .filter(entry => entry.external).map(entry => entry.path);
    const manifest = runtimeManifest(imports);
    fs.writeFileSync(path.join(out, "runtime.json"), JSON.stringify(manifest, null, 2) + "\n");
    console.log("Standalone external drivers:", manifest.drivers.join(", "));
}

buildExtension().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
