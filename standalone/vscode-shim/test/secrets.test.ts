import { describe, expect, it } from "vitest";
import { MemorySecretStorage } from "../src";

describe("SecretStorage", () => {
  it("stores, deletes, and emits changes in memory", async () => {
    const secrets = new MemorySecretStorage();
    const changedKeys: string[] = [];
    const disposable = secrets.onDidChange((event) => changedKeys.push(event.key));

    await secrets.store("token", "one");
    await expect(secrets.get("token")).resolves.toBe("one");
    await secrets.delete("missing");
    await secrets.delete("token");
    await expect(secrets.get("token")).resolves.toBeUndefined();

    disposable.dispose();
    await secrets.store("token", "two");

    expect(changedKeys).toEqual(["token", "token"]);
  });

  it("isolates values and change events between sessions", async () => {
    const first = new MemorySecretStorage();
    const second = new MemorySecretStorage();
    const changes: string[] = [];
    second.onDidChange(event => changes.push(event.key));
    await first.store("token", "first");
    await expect(second.get("token")).resolves.toBeUndefined();
    await second.store("token", "second");
    await first.delete("token");
    await expect(second.get("token")).resolves.toBe("second");
    expect(changes).toEqual(["token"]);
  });
});
