import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import runtime from "./extension-runtime.cjs";

const standaloneRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const defaultExtensionsDir = path.join(standaloneRoot, "extensions");
const expectedExtensionNames = ["dbclient"];
const allowedFiles = new Set([".gitkeep"]);
const requiredAirDbEntries = [
  "package.json",
  "out/extension.js",
  "out/runtime.json",
  "out/webview/js/list.js",
  "resources",
  "syntaxes",
  "l10n"
];

export async function checkPreparedExtensions({ extensionsDir = defaultExtensionsDir } = {}) {
  const entries = await fs.readdir(extensionsDir, { withFileTypes: true });
  const directories = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const unexpectedFiles = entries
    .filter((entry) => entry.isFile() && !allowedFiles.has(entry.name))
    .map((entry) => entry.name)
    .sort();
  const unsupportedEntries = entries
    .filter((entry) => !entry.isDirectory() && !entry.isFile())
    .map((entry) => entry.name)
    .sort();

  assertSameList(directories, expectedExtensionNames, "Prepared standalone extensions must contain only DB Client");

  if (unexpectedFiles.length > 0) {
    throw new Error(`Unexpected file(s) in standalone/extensions: ${unexpectedFiles.join(", ")}`);
  }
  if (unsupportedEntries.length > 0) {
    throw new Error(`Unsupported entry type(s) in standalone/extensions: ${unsupportedEntries.join(", ")}`);
  }

  const dbclientDir = path.join(extensionsDir, "dbclient");
  for (const entry of requiredAirDbEntries) {
    try {
      await fs.access(path.join(dbclientDir, entry));
    } catch {
      throw new Error(`Missing required DB Client extension entry: ${entry}`);
    }
  }

  const manifest = JSON.parse(await fs.readFile(path.join(dbclientDir, "package.json"), "utf8"));
  if (manifest.name !== "dbclient" || manifest.publisher !== "jry") {
    throw new Error(`Unexpected DB Client extension identity: ${manifest.publisher}.${manifest.name}`);
  }

  const prepared = JSON.parse(await fs.readFile(path.join(dbclientDir, "out/runtime.json"), "utf8"));
  assert.deepEqual(prepared, runtime.runtimeManifest(runtime.drivers));
  const extension = await fs.realpath(dbclientDir);
  const resolve = createRequire(path.join(extension, "out/extension.js")).resolve;
  for (const [name, version] of Object.entries(prepared.dependencies)) {
    const dir = path.join(extension, "node_modules", name);
    const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8"));
    assert.equal(pkg.name, name);
    assert.equal(pkg.version, version, `Unexpected version of ${name}`);
    const entry = name.startsWith("@duckdb/node-bindings-") ? `${name}/duckdb.node` : name;
    assert.ok(resolve(entry).startsWith(dir + path.sep), `${entry} resolves outside the prepared extension`);
  }

  console.log("Prepared standalone extension set contains only DB Client.");
}

if (isCliEntryPoint()) {
  try {
    await checkPreparedExtensions({
      extensionsDir: process.env.DBCLIENT_STANDALONE_EXTENSIONS ?? defaultExtensionsDir
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

function assertSameList(actual, expected, message) {
  if (actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) {
    throw new Error(`${message}. Actual: ${actual.join(", ") || "(none)"}`);
  }
}

function isCliEntryPoint() {
  return process.argv[1] ? import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href : false;
}
