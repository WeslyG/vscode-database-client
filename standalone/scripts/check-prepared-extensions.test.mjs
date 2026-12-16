import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, it } from "node:test";
import { checkPreparedExtensions } from "./check-prepared-extensions.mjs";
import runtime from "./extension-runtime.cjs";

const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "check-prepared-extensions.mjs");
const tempRoots = [];

async function tempRoot() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "DB Client Тест-"));
  tempRoots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("prepared standalone extension set guard", () => {
  it("requires a review when esbuild leaves a new runtime import external", () => {
    assert.throws(() => runtime.runtimeManifest([...runtime.drivers, "new-driver"]), /new-driver/);
  });

  it("accepts only the prepared DB Client extension and .gitkeep", async () => {
    const extensionsDir = await prepareExtensionsDir();

    await checkPreparedExtensions({ extensionsDir });
  });

  it("rejects an extra extension directory", async () => {
    const extensionsDir = await prepareExtensionsDir();
    await fs.mkdir(path.join(extensionsDir, "other-extension"));

    await assert.rejects(
      () => checkPreparedExtensions({ extensionsDir }),
      /Prepared standalone extensions must contain only DB Client/
    );
  });

  it("rejects unexpected files next to bundled extensions", async () => {
    const extensionsDir = await prepareExtensionsDir();
    await fs.writeFile(path.join(extensionsDir, "notes.txt"), "unexpected");

    await assert.rejects(
      () => checkPreparedExtensions({ extensionsDir }),
      /Unexpected file\(s\) in standalone\/extensions: notes\.txt/
    );
  });

  it("rejects a prepared DB Client extension with missing runtime entry", async () => {
    const extensionsDir = await prepareExtensionsDir();
    await fs.rm(path.join(extensionsDir, "dbclient", "out", "extension.js"));

    await assert.rejects(
      () => checkPreparedExtensions({ extensionsDir }),
      /Missing required DB Client extension entry: out\/extension\.js/
    );
  });

  it("rejects a mismatched extension identity", async () => {
    const extensionsDir = await prepareExtensionsDir({
      manifest: {
        name: "not-dbclient",
        publisher: "jry"
      }
    });

    await assert.rejects(
      () => checkPreparedExtensions({ extensionsDir }),
      /Unexpected DB Client extension identity: jry\.not-dbclient/
    );
  });

  it("rejects a missing runtime package even when the checkout has it installed", async () => {
    const extensionsDir = await prepareExtensionsDir();
    await fs.rm(path.join(extensionsDir, "dbclient", "node_modules", "amqplib", "package.json"));
    await assert.rejects(checkPreparedExtensions({ extensionsDir }), /amqplib/);
  });

  it("rejects a DuckDB package containing only its manifest", async () => {
    const extensionsDir = await prepareExtensionsDir();
    const binding = `@duckdb/node-bindings-${process.platform}-${process.arch}`;
    await fs.rm(path.join(extensionsDir, "dbclient", "node_modules", binding, "duckdb.node"));
    await assert.rejects(checkPreparedExtensions({ extensionsDir }), /duckdb\.node/);
  });

  it("honors DBCLIENT_STANDALONE_EXTENSIONS for the CLI entry point", async () => {
    const extensionsDir = await prepareExtensionsDir();
    const result = spawnSync(process.execPath, [scriptPath], {
      env: {
        ...process.env,
        DBCLIENT_STANDALONE_EXTENSIONS: extensionsDir
      },
      encoding: "utf8"
    });

    assert.equal(result.status, 0);
    assert.match(result.stdout, /Prepared standalone extension set contains only DB Client\./);
    assert.equal(result.stderr, "");
  });

  it("returns a non-zero CLI status for invalid extension contents", async () => {
    const extensionsDir = await prepareExtensionsDir();
    await fs.mkdir(path.join(extensionsDir, "other-extension"));

    const result = spawnSync(process.execPath, [scriptPath], {
      env: {
        ...process.env,
        DBCLIENT_STANDALONE_EXTENSIONS: extensionsDir
      },
      encoding: "utf8"
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Prepared standalone extensions must contain only DB Client/);
  });
});

async function prepareExtensionsDir({ manifest = { name: "dbclient", publisher: "jry" } } = {}) {
  const root = await tempRoot();
  const extensionsDir = path.join(root, "extensions");
  const dbclientDir = path.join(extensionsDir, "dbclient");

  await fs.mkdir(path.join(dbclientDir, "out"), { recursive: true });
  await fs.mkdir(path.join(dbclientDir, "out/webview/js"), { recursive: true });
  await fs.writeFile(path.join(dbclientDir, "out/webview/js/list.js"), "/* list */");
  const prepared = runtime.runtimeManifest(runtime.drivers);
  for (const [name, version] of Object.entries(prepared.dependencies)) {
    const dir = path.join(dbclientDir, "node_modules", name);
    await fs.mkdir(dir, { recursive: true });
    const entry = name.startsWith("@duckdb/node-bindings-") ? "duckdb.node" : "index.js";
    await fs.writeFile(path.join(dir, entry), "");
    await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name, version }));
  }
  await fs.writeFile(path.join(dbclientDir, "out/runtime.json"), JSON.stringify(prepared));
  await fs.mkdir(path.join(dbclientDir, "resources"), { recursive: true });
  await fs.mkdir(path.join(dbclientDir, "syntaxes"), { recursive: true });
  await fs.mkdir(path.join(dbclientDir, "l10n"), { recursive: true });
  await fs.writeFile(path.join(extensionsDir, ".gitkeep"), "");
  await fs.writeFile(path.join(dbclientDir, "out", "extension.js"), "exports.activate = function activate() {};\n");
  await fs.writeFile(path.join(dbclientDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  return extensionsDir;
}
