import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createExtensionContext } from "../src/extensionContext";

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/");
}

describe("createExtensionContext", () => {
  let root: string;
  let extensionPath: string;
  let storageRoot: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "DB Client Контекст-"));
    extensionPath = path.join(root, "extensions", "context-test");
    storageRoot = path.join(root, "storage");
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("exposes storage path aliases and log URI", () => {
    const context = createExtensionContext({ extensionPath, storageRoot });

    expect(normalizePath(context.storagePath)).toBe(normalizePath(path.join(storageRoot, "workspace", "default")));
    expect(normalizePath(context.globalStoragePath)).toBe(normalizePath(path.join(storageRoot, "global")));
    expect(normalizePath(context.storageUri.fsPath)).toBe(normalizePath(context.storagePath));
    expect(normalizePath(context.globalStorageUri.fsPath)).toBe(normalizePath(context.globalStoragePath));
    expect(normalizePath(context.logUri.fsPath)).toBe(normalizePath(path.join(storageRoot, "logs")));
  });

  it("resolves extension-relative and absolute paths", () => {
    const context = createExtensionContext({ extensionPath, storageRoot });
    const absolutePath = path.resolve(storageRoot, "outside.txt");

    expect(normalizePath(context.asAbsolutePath("media/icon.svg"))).toBe(
      normalizePath(path.join(extensionPath, "media", "icon.svg"))
    );
    expect(normalizePath(context.asAbsolutePath("../shared/file.txt"))).toBe(
      normalizePath(path.resolve(extensionPath, "../shared/file.txt"))
    );
    expect(normalizePath(context.asAbsolutePath(absolutePath))).toBe(normalizePath(absolutePath));
  });

  it("persists global and workspace state across context recreation", async () => {
    const firstContext = createExtensionContext({ extensionPath, storageRoot });
    await firstContext.globalState.update("global.key", { enabled: true });
    await firstContext.workspaceState.update("workspace.key", ["fixture"]);

    const reloadedContext = createExtensionContext({ extensionPath, storageRoot });

    expect(reloadedContext.globalState.get("global.key")).toEqual({ enabled: true });
    expect(reloadedContext.workspaceState.get("workspace.key")).toEqual(["fixture"]);
  });

  it("persists secrets under global storage and emits changes", async () => {
    const context = createExtensionContext({ extensionPath, storageRoot });
    const changedKeys: string[] = [];
    context.secrets.onDidChange((event) => changedKeys.push(event.key));

    await context.secrets.store("token", "secret-value");
    await expect(context.secrets.get("token")).resolves.toBe("secret-value");

    const reloadedContext = createExtensionContext({ extensionPath, storageRoot });
    await expect(reloadedContext.secrets.get("token")).resolves.toBe("secret-value");

    await context.secrets.delete("token");
    const deletedContext = createExtensionContext({ extensionPath, storageRoot });
    await expect(deletedContext.secrets.get("token")).resolves.toBeUndefined();

    expect(changedKeys).toEqual(["token", "token"]);
    expect(fs.existsSync(path.join(storageRoot, "global", "secrets.json"))).toBe(true);
  });

  it("keeps workspace state isolated by workspace root", async () => {
    const firstWorkspace = createExtensionContext({
      extensionPath,
      storageRoot,
      workspaceRoot: path.join(storageRoot, "workspace-a")
    });
    const secondWorkspace = createExtensionContext({
      extensionPath,
      storageRoot,
      workspaceRoot: path.join(storageRoot, "workspace-b")
    });

    await firstWorkspace.workspaceState.update("workspace.key", "a");
    await secondWorkspace.workspaceState.update("workspace.key", "b");

    expect(firstWorkspace.workspaceState.get("workspace.key")).toBe("a");
    expect(secondWorkspace.workspaceState.get("workspace.key")).toBe("b");
    expect(firstWorkspace.storagePath).not.toBe(secondWorkspace.storagePath);
  });
});
