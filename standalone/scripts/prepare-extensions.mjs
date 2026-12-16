import fs from "node:fs/promises";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import runtime from "./extension-runtime.cjs";

const standaloneRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(standaloneRoot, "..");
const target = path.join(standaloneRoot, "extensions", "dbclient");

const requiredEntries = [
  "package.json",
  "resources",
  "syntaxes",
  "l10n"
];

const output = path.join(standaloneRoot, "out");
const manifest = JSON.parse(await fs.readFile(path.join(output, "runtime.json"), "utf8"));
assert.deepEqual(manifest, runtime.runtimeManifest(runtime.drivers));

await fs.rm(target, { recursive: true, force: true });
await fs.mkdir(target, { recursive: true });

for (const entry of ["extension.js", "runtime.json", "webview"]) {
  await fs.cp(path.join(output, entry), path.join(target, "out", entry), { recursive: true });
}
for (const name of Object.keys(manifest.dependencies)) {
  const entry = path.join("node_modules", name);
  await fs.cp(path.join(repoRoot, entry), path.join(target, entry), {
    recursive: true,
    filter: async source => {
      if ((await fs.lstat(source)).isSymbolicLink()) throw new Error(`Linked runtime dependency: ${source}`);
      return path.basename(source) !== "node_modules";
    }
  });
}

for (const entry of requiredEntries) {
  const source = path.join(repoRoot, entry);
  const destination = path.join(target, entry);
  await fs.cp(source, destination, { recursive: true });
}

const rootEntries = await fs.readdir(repoRoot);
for (const entry of rootEntries) {
  if (/^package\.nls(?:\..+)?\.json$/.test(entry)) {
    await fs.copyFile(path.join(repoRoot, entry), path.join(target, entry));
  }
}

console.log(`Prepared built-in DB Client extension at ${target}`);
