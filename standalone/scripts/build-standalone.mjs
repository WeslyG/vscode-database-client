import { stageHostDependencies } from "./stage-host.mjs";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ensureNodeRuntimeStaged,
  nodeExecutableName,
  platformNodeRuntimeDirName,
  validateNodeRuntime
} from "./node-runtime.mjs";

const standaloneRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packagedResourcesRoot = path.join(standaloneRoot, ".packaged-resources");
const packagedNodeModulesRoot = path.join(packagedResourcesRoot, "node_modules");

function run(args, cwd = standaloneRoot) {
  const result = spawnSync("npm", args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32"
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function assertExists(resourcePath, root = standaloneRoot) {
  const absolutePath = path.join(root, resourcePath);
  if (!fs.existsSync(absolutePath)) {
    console.error(`Standalone package resource is missing: ${absolutePath}`);
    process.exit(1);
  }
}

function validatePackagedResolverLayout() {
  const checkRoot = path.join(packagedResourcesRoot, "__resolver-check__");
  const checkDir = path.join(checkRoot, "extension-host", "dist");
  const checkPath = path.join(checkDir, "check.mjs");

  fs.rmSync(checkRoot, { recursive: true, force: true });
  fs.mkdirSync(checkDir, { recursive: true });
  fs.writeFileSync(
    checkPath,
    [
      "import { createRequire } from 'node:module';",
      "const require = createRequire(import.meta.url);",
      "const shimPath = require.resolve('@dbclient-standalone/vscode-shim');",
      "if (!shimPath.includes('node_modules')) throw new Error(`Unexpected shim resolution: ${shimPath}`);",
      "const protocolPath = require.resolve('@dbclient-standalone/protocol');",
      "if (!protocolPath.includes('node_modules')) throw new Error(`Unexpected protocol resolution: ${protocolPath}`);",
      "const shim = await import('@dbclient-standalone/vscode-shim');",
      "if (typeof shim.CommandRegistry !== 'function') throw new Error('Shim package did not load CommandRegistry');"
    ].join("\n")
  );

  const result = spawnSync(process.execPath, [checkPath], {
    cwd: packagedResourcesRoot,
    encoding: "utf8"
  });

  fs.rmSync(checkRoot, { recursive: true, force: true });

  if (result.status !== 0) {
    console.error("Packaged Node resolver validation failed.");
    if (result.stdout) {
      console.error(result.stdout);
    }
    if (result.stderr) {
      console.error(result.stderr);
    }
    process.exit(result.status ?? 1);
  }
}

run(["run", "build"]);
run(["run", "build:dbclient"]);
run(["run", "prepare:extensions"]);
run(["run", "check:prepared-extensions"]);
fs.rmSync(packagedNodeModulesRoot, { recursive: true, force: true });
stageHostDependencies(packagedNodeModulesRoot);
fs.writeFileSync(path.join(packagedNodeModulesRoot, ".gitkeep"), "");
const packagedNodeRuntime = ensureNodeRuntimeStaged({
  standaloneRoot,
  env: process.env,
  platform: process.platform,
  arch: process.arch
});
const packagedNodeVersion = validateNodeRuntime(packagedNodeRuntime);
console.log(
  `Packaged Node runtime ${packagedNodeVersion} at ${path.relative(standaloneRoot, packagedNodeRuntime)}`
);

for (const resourcePath of [
  "extension-host/dist/main.js",
  "vscode-shim/dist/index.js",
  "protocol/dist/index.js",
  "extensions",
  ".packaged-resources/node_modules/@dbclient-standalone/vscode-shim/package.json",
  ".packaged-resources/node_modules/@dbclient-standalone/vscode-shim/dist/index.js",
  ".packaged-resources/node_modules/@dbclient-standalone/protocol/package.json",
  ".packaged-resources/node_modules/@dbclient-standalone/protocol/dist/index.js",
  `runtime/node/${platformNodeRuntimeDirName()}/${nodeExecutableName()}`
]) {
  assertExists(resourcePath);
}
validatePackagedResolverLayout();

run(["run", "tauri", "--workspace", "@dbclient-standalone/app", "--", "build"]);
