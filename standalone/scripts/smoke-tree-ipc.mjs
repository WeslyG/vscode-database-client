import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const storage = await fs.mkdtemp(path.join(os.tmpdir(), "dbclient-sidebar-"));
const child = spawn(process.execPath, ["extension-host/dist/main.js"], {
  cwd: root,
  env: {
    ...process.env,
    DBCLIENT_STANDALONE_EXTENSIONS: path.join(root, "extensions"),
    DBCLIENT_STANDALONE_STORAGE: storage,
    DBCLIENT_STANDALONE_WORKSPACE: storage
  },
  stdio: ["pipe", "pipe", "inherit"]
});
const closed = once(child, "close");
const timeout = setTimeout(() => child.kill(), 15000);

try {
  await checkSidebar();
} finally {
  clearTimeout(timeout);
  child.kill();
  await closed;
  await fs.rm(storage, { recursive: true, force: true });
}

async function checkSidebar() {
  const viewId = "dbclient.connections";
  let panelId;
  let contributed = false;
  let script;
  let delivered = false;
  let rows;
  for await (const line of createInterface({ input: child.stdout })) {
    if (!line.startsWith("{")) continue;
    const { kind, group, payload, id, ok, error } = JSON.parse(line);
    if (group === "extension.registerContributions") {
      const extension = payload.extensions.find(item => item.extensionId === "jry.dbclient");
      const views = extension?.manifest.contributes.views["activitybar-dbclient-sql"] ?? [];
      contributed = views.some(view => view.id === viewId && view.type === "webview");
    }
    if (group === "webviewView.create" && payload.viewId === viewId) {
      assert.equal(payload.extensionId, "jry.dbclient");
      panelId = payload.panelId;
    }
    if (group === "webviewView.setHtml" && payload.panelId === panelId) {
      assert.equal(payload.viewId, viewId);
      // The shim encodes the entire resource path, including list.js.
      const src = payload.html.match(/<script\b[^>]*\bsrc="([^"]+)"/)?.[1];
      const uri = new URL(src);
      assert.equal(uri.protocol, "standalone-resource:");
      assert.equal(decodeURIComponent(uri.host), panelId);
      script = path.resolve(Buffer.from(uri.pathname.slice(1), "base64url").toString());
      assert.equal(script, path.join(root, "extensions/dbclient/out/webview/js/list.js"));
      assert.ok((await fs.stat(script)).size > 0);
    }
    if (group === "extension.activated") {
      assert.deepEqual(payload.loaded, ["jry.dbclient"]);
      assert.ok(contributed && panelId && script, "Missing sidebar contribution, creation or list.js");
      child.stdin.write(JSON.stringify({
        kind: "request", id: "sidebar-ready", group: "webview.receiveMessage",
        payload: { panelId, message: { type: "ready" } }
      }) + "\n");
    }
    if (kind === "response" && id === "sidebar-ready") {
      assert.ok(ok, error);
      assert.equal(payload.delivered, true);
      delivered = true;
    }
    if (group === "webviewView.postMessage" && payload.panelId === panelId && payload.message.type === "rows") {
      rows = payload.message.rows;
      assert.ok(Array.isArray(rows));
    }
    if (delivered && rows) {
      console.log(`Resolved ${viewId} with list.js and ${rows.length} root row(s).`);
      return;
    }
  }
  throw new Error(`Sidebar IPC stopped before ready: panel=${panelId}, script=${script}, delivered=${delivered}`);
}
