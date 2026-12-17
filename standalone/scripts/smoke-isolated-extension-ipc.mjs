import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkPreparedExtensions } from "./check-prepared-extensions.mjs";
import { stageHostDependencies } from "./stage-host.mjs";

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = await fs.mkdtemp(path.join(os.tmpdir(), "DB Client Установка-"));
const options = {
  cwd: root,
  env: { ...process.env, NODE_PATH: "", NODE_OPTIONS: "--no-global-search-paths" },
  stdio: "inherit"
};

try {
  const relative = path.relative(await fs.realpath(path.dirname(source)), await fs.realpath(root));
  assert.ok(relative.startsWith(".." + path.sep) || path.isAbsolute(relative), "Set TEMP outside the checkout");

  await copy("extension-host/dist");
  await copy("extensions");
  stageHostDependencies(path.join(root, "node_modules"));
  await checkPreparedExtensions({ extensionsDir: path.join(root, "extensions") });
  await checkWebviewScripts();
  await checkDrivers();

  await smoke("tree");
  if (process.argv.includes("--all")) {
    await copy("extension-host/test/fixtures-compat");
    for (const scenario of [
      "dialog", "file-dialog", "text-document", "external-actions", "workbench-feedback",
      "workspace-fs", "workspace-metadata", "notification", "webview", "extension-diagnostics", "vscode-api-compat"
    ]) await smoke(scenario);
  }
} finally {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
}

async function copy(entry) {
  await fs.cp(path.join(source, entry), path.join(root, entry), {
    recursive: true,
    filter: async file => {
      if ((await fs.lstat(file)).isSymbolicLink()) throw new Error(`Unexpected link: ${file}`);
      return true;
    }
  });
}

async function smoke(name) {
  console.log(`\n=== isolated smoke:${name}-ipc ===`);
  const script = `scripts/smoke-${name}-ipc.mjs`;
  await copy(script);
  execFileSync(process.execPath, [script], options);
}

async function checkWebviewScripts() {
  const webview = path.join(root, "extensions/dbclient/out/webview");
  for (const [page, entry] of [["queryWorkspace", "queryWorkspace"], ["result", "query"], ["app", "app"]]) {
    const html = await fs.readFile(path.join(webview, page + ".html"), "utf8");
    const scripts = Array.from(html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g), match => match[1]);
    for (const src of scripts) {
      assert.match(src, /^js\/[\w.-]+\.js$/, page + " has invalid standalone resource suffix " + src);
      assert.ok((await fs.stat(path.join(webview, src))).size > 0);
    }
    assert.ok(scripts.includes("js/" + entry + ".js"), "Missing script for " + page);
    assert.ok(scripts.includes("js/vendor.js"), "Missing shared vendor script for " + page);
  }
}

async function checkDrivers() {
  // Drivers are lazy. Successful activation alone cannot detect a missing binary.
  const extension = path.join(root, "extensions/dbclient");
  const native = `@duckdb/node-bindings-${process.platform}-${process.arch}/duckdb.node`;
  const file = path.join(extension, "node_modules", native);
  const load = ["-e", `
    const { createRequire } = require("node:module");
    const path = require("node:path");
    const load = createRequire(path.resolve("out/extension.js"));
    for (const driver of load("./runtime.json").drivers) {
      const resolved = load.resolve(driver);
      if (!resolved.startsWith(path.resolve("node_modules") + path.sep)) throw new Error(resolved);
      load(driver);
      console.log("Loaded isolated driver", driver);
    }
  `];
  await fs.rename(file, file + ".missing");
  assert.throws(
    () => execFileSync(process.execPath, load, { ...options, cwd: extension, stdio: "pipe" }),
    error => error.stderr?.toString().includes(`Cannot find module '${native}'`)
  );
  console.log("Rejected missing", native);
  await fs.rename(file + ".missing", file);
  execFileSync(process.execPath, load, { ...options, cwd: extension });
}
