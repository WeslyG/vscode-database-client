import { describe, expect, it } from "vitest";
import { initialWorkbenchState, workbenchReducer } from "./workbenchStore";
import type { ExtensionDiagnosticState } from "./types";

describe("workbenchReducer", () => {
  it("registers containers and selects the first one", () => {
    const state = workbenchReducer(initialWorkbenchState, {
      type: "containers/register",
      containers: [{ id: "activitybar.dbclient.sql", title: "DB Client" }]
    });

    expect(state.activeContainerId).toBe("activitybar.dbclient.sql");
  });

  it("stores context keys and filtered menu contributions defensively", () => {
    const menus = {
      commandPalette: [{ command: "fixture.run", when: "fixture.enabled", extensionId: "fixture.one" }]
    };
    const contextKeys = { "fixture.enabled": true };
    const state = workbenchReducer(initialWorkbenchState, {
      type: "menus/register",
      menus,
      contextKeys
    });

    menus.commandPalette[0]!.command = "fixture.tampered";
    contextKeys["fixture.enabled"] = false;

    expect(state.contextKeys).toEqual({ "fixture.enabled": true });
    expect(state.menus.commandPalette).toEqual([
      { command: "fixture.run", when: "fixture.enabled", extensionId: "fixture.one" }
    ]);
  });

  it("opens editors and updates active editor", () => {
    const state = workbenchReducer(initialWorkbenchState, {
      type: "editor/open",
      editor: { id: "editor:query-1", documentId: "query-1", title: "Query", language: "sql", content: "select 1" }
    });

    expect(state.activeEditorId).toBe("editor:query-1");
    expect(state.editors[0].content).toBe("select 1");
  });

  it("updates editor active, selection, and document content state", () => {
    const first = workbenchReducer(initialWorkbenchState, {
      type: "editor/open",
      editor: { id: "editor:query-1", documentId: "query-1", title: "Query 1", content: "select 1" }
    });
    const second = workbenchReducer(first, {
      type: "editor/open",
      editor: { id: "editor:query-2", documentId: "query-2", title: "Query 2", content: "select 2" }
    });
    const activated = workbenchReducer(second, { type: "editor/activate", id: "editor:query-1" });
    const selected = workbenchReducer(activated, {
      type: "editor/selection",
      id: "editor:query-1",
      selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } }
    });
    const changed = workbenchReducer(selected, {
      type: "editor/content",
      documentId: "query-1",
      version: 2,
      content: "select 42"
    });

    expect(changed.activeEditorId).toBe("editor:query-1");
    expect(changed.editors.find((editor) => editor.id === "editor:query-1")).toMatchObject({
      content: "select 42",
      version: 2,
      selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } }
    });
  });

  it("inserts child nodes under the requested parent", () => {
    const registered = workbenchReducer(initialWorkbenchState, {
      type: "tree/register",
      tree: {
        id: "fixture.view",
        name: "Fixture",
        nodes: [{ id: "root", label: "Root", collapsibleState: 1 }]
      }
    });

    const state = workbenchReducer(registered, {
      type: "tree/updateChildren",
      id: "fixture.view",
      parentNodeId: "root",
      nodes: [{ id: "child", label: "Child", collapsibleState: 0 }]
    });

    expect(state.treeViews["fixture.view"].nodes[0]).toMatchObject({
      id: "root",
      loaded: true,
      children: [{ id: "child", label: "Child" }]
    });
  });

  it("marks tree nodes as loading", () => {
    const registered = workbenchReducer(initialWorkbenchState, {
      type: "tree/register",
      tree: {
        id: "fixture.view",
        name: "Fixture",
        nodes: [{ id: "root", label: "Root", collapsibleState: 1 }]
      }
    });

    const state = workbenchReducer(registered, {
      type: "tree/loading",
      id: "fixture.view",
      nodeId: "root",
      loading: true
    });

    expect(state.treeViews["fixture.view"].nodes[0]).toMatchObject({ loading: true });
  });

  it("stores messages destined for a webview panel", () => {
    const opened = workbenchReducer(initialWorkbenchState, {
      type: "webview/open",
      webview: { id: "panel-1", title: "Panel", html: "", localResourceRoots: [] }
    });

    const state = workbenchReducer(opened, {
      type: "webview/message",
      id: "panel-1",
      message: { type: "syncState" }
    });

    expect(state.webviews[0].messages).toEqual([{ type: "syncState" }]);
  });

  it("stores webview views and updates their HTML and queued messages", () => {
    const opened = workbenchReducer(initialWorkbenchState, {
      type: "webviewView/open",
      webview: {
        id: "fixture.one:webviewView:fixture.sidebar",
        title: "Fixture Sidebar",
        viewType: "fixture.sidebar",
        extensionId: "fixture.one",
        html: "",
        localResourceRoots: ["C:/fixture/media"]
      }
    });
    const withHtml = workbenchReducer(opened, {
      type: "webviewView/html",
      id: "fixture.one:webviewView:fixture.sidebar",
      html: "<main>Sidebar</main>"
    });
    const withMessage = workbenchReducer(withHtml, {
      type: "webviewView/message",
      id: "fixture.one:webviewView:fixture.sidebar",
      message: { type: "refresh" }
    });

    expect(withMessage.webviewViews).toEqual([
      {
        id: "fixture.one:webviewView:fixture.sidebar",
        title: "Fixture Sidebar",
        viewType: "fixture.sidebar",
        extensionId: "fixture.one",
        html: "<main>Sidebar</main>",
        localResourceRoots: ["C:/fixture/media"],
        messages: [{ type: "refresh" }]
      }
    ]);
  });

  it("stores webview render errors", () => {
    const opened = workbenchReducer(initialWorkbenchState, {
      type: "webview/open",
      webview: { id: "panel-1", title: "Panel", html: "", localResourceRoots: [] }
    });

    const state = workbenchReducer(opened, {
      type: "webview/error",
      id: "panel-1",
      error: "Failed to load app.js"
    });

    expect(state.webviews[0].error).toBe("Failed to load app.js");
  });

  it("opens and closes extension dialogs", () => {
    const opened = workbenchReducer(initialWorkbenchState, {
      type: "dialog/open",
      dialog: {
        requestId: "dialog-1",
        group: "dialog.showInputBox",
        extensionId: "fixture.one",
        payload: { placeHolder: "Name" }
      }
    });

    expect(opened.dialogs).toEqual([
      {
        requestId: "dialog-1",
        group: "dialog.showInputBox",
        extensionId: "fixture.one",
        payload: { placeHolder: "Name" }
      }
    ]);

    const closed = workbenchReducer(opened, { type: "dialog/close", requestId: "dialog-1" });
    expect(closed.dialogs).toEqual([]);
  });

  it("closes notifications by id", () => {
    const shown = workbenchReducer(initialWorkbenchState, {
      type: "notification/show",
      notification: {
        id: "notification-1",
        level: "info",
        message: "Saved"
      }
    });

    const closed = workbenchReducer(shown, {
      type: "notification/close",
      id: "notification-1"
    });

    expect(closed.notifications).toEqual([]);
  });

  it("stores output channels with append, clear, hide, and dispose behavior", () => {
    const created = workbenchReducer(initialWorkbenchState, {
      type: "output/create",
      output: { id: "output-1", name: "Feedback", extensionId: "fixture.one", visible: false, content: "" }
    });
    const appended = workbenchReducer(created, {
      type: "output/append",
      id: "output-1",
      name: "Feedback",
      value: "select 1\n"
    });
    const shown = workbenchReducer(appended, { type: "output/show", id: "output-1" });
    const cleared = workbenchReducer(shown, { type: "output/clear", id: "output-1" });
    const hidden = workbenchReducer(cleared, { type: "output/hide", id: "output-1" });
    const disposed = workbenchReducer(hidden, { type: "output/dispose", id: "output-1" });

    expect(appended.outputs[0].content).toBe("select 1\n");
    expect(shown.activeOutputId).toBe("output-1");
    expect(cleared.outputs[0].content).toBe("");
    expect(hidden.activeOutputId).toBeUndefined();
    expect(disposed.outputs).toEqual([]);
  });

  it("upserts status bar items and removes disposed items", () => {
    const shown = workbenchReducer(initialWorkbenchState, {
      type: "statusBar/upsert",
      item: {
        id: "status-1",
        alignment: 1,
        priority: 100,
        text: "Ready",
        tooltip: "Connected",
        command: { command: "fixture.refresh", arguments: ["primary"] },
        visible: true,
        order: 1
      }
    });
    const updated = workbenchReducer(shown, {
      type: "statusBar/upsert",
      item: {
        id: "status-1",
        alignment: 1,
        priority: 100,
        text: "Busy",
        visible: true,
        order: 99
      }
    });
    const hidden = workbenchReducer(updated, { type: "statusBar/hide", id: "status-1" });
    const disposed = workbenchReducer(hidden, { type: "statusBar/dispose", id: "status-1" });

    expect(shown.statusBarItems[0]).toMatchObject({ text: "Ready", order: 1 });
    expect(updated.statusBarItems[0]).toMatchObject({ text: "Busy", order: 1 });
    expect(hidden.statusBarItems[0].visible).toBe(false);
    expect(disposed.statusBarItems).toEqual([]);
  });

  it("stores progress lifecycle state", () => {
    const started = workbenchReducer(initialWorkbenchState, {
      type: "progress/start",
      progress: {
        id: "progress-1",
        extensionId: "fixture.one",
        title: "Loading",
        location: 15,
        cancellable: true
      }
    });
    const reported = workbenchReducer(started, {
      type: "progress/report",
      id: "progress-1",
      message: "Half",
      increment: 50
    });
    const ended = workbenchReducer(reported, { type: "progress/end", id: "progress-1" });

    expect(reported.progresses).toEqual([
      {
        id: "progress-1",
        extensionId: "fixture.one",
        title: "Loading",
        location: 15,
        cancellable: true,
        message: "Half",
        increment: 50
      }
    ]);
    expect(ended.progresses).toEqual([]);
  });

  it("handles virtual terminal show, hide, append, and dispose", () => {
    const created = workbenchReducer(initialWorkbenchState, {
      type: "terminal/open",
      terminal: { id: "terminal-1", name: "Feedback Terminal", lines: [], visible: false }
    });
    const appended = workbenchReducer(created, {
      type: "terminal/append",
      id: "terminal-1",
      name: "Feedback Terminal",
      line: "select 1"
    });
    const shown = workbenchReducer(appended, { type: "terminal/show", id: "terminal-1" });
    const hidden = workbenchReducer(shown, { type: "terminal/hide", id: "terminal-1" });
    const disposed = workbenchReducer(hidden, { type: "terminal/dispose", id: "terminal-1" });

    expect(appended.terminals[0].lines).toEqual(["select 1"]);
    expect(shown.terminals[0].visible).toBe(true);
    expect(hidden.terminals[0].visible).toBe(false);
    expect(disposed.terminals).toEqual([]);
  });

  it("replaces extension diagnostics snapshots idempotently", () => {
    const first = workbenchReducer(initialWorkbenchState, {
      type: "diagnostics/extensions",
      extensions: [{
        id: "acme.fixture",
        extensionPath: "C:/extensions/fixture",
        commandCount: 1,
        status: "activated",
        events: []
      }]
    });
    const second = workbenchReducer(first, {
      type: "diagnostics/extensions",
      extensions: [{
        id: "acme.fixture",
        extensionPath: "C:/extensions/fixture",
        commandCount: 2,
        status: "failed",
        lastError: "boom",
        events: []
      }]
    });

    expect(second.diagnostics.extensions).toEqual([{
      id: "acme.fixture",
      extensionPath: "C:/extensions/fixture",
      commandCount: 2,
      status: "failed",
      lastError: "boom",
      events: []
    }]);
  });

  it("stores extension diagnostics snapshots defensively", () => {
    const extensions: ExtensionDiagnosticState[] = [{
      id: "acme.fixture",
      extensionPath: "C:/extensions/fixture",
      activationEvents: ["onStartupFinished"],
      contributedViews: ["fixture.view"],
      commandCount: 1,
      status: "activated",
      events: [{
        id: "diagnostic-1",
        extensionPath: "C:/extensions/fixture",
        timestamp: "2026-07-08T00:00:00.000Z",
        phase: "activation",
        status: "activated",
        message: "Activated extension",
        details: {
          resolvedMain: "C:/extensions/fixture/extension.js",
          nested: { path: "C:/extensions/fixture/extension.js" }
        }
      }]
    }];

    const state = workbenchReducer(initialWorkbenchState, {
      type: "diagnostics/extensions",
      extensions
    });
    const fixture = extensions[0]!;
    const event = fixture.events[0]!;
    fixture.activationEvents!.push("tampered");
    fixture.contributedViews!.push("tampered.view");
    event.message = "Tampered";
    event.details!.resolvedMain = "C:/tampered.js";
    (event.details!.nested as Record<string, unknown>).path = "C:/tampered-nested.js";

    const extension = state.diagnostics.extensions[0];
    expect(extension.activationEvents).toEqual(["onStartupFinished"]);
    expect(extension.contributedViews).toEqual(["fixture.view"]);
    expect(extension.events[0].message).toBe("Activated extension");
    expect(extension.events[0].details).toEqual({
      resolvedMain: "C:/extensions/fixture/extension.js",
      nested: { path: "C:/extensions/fixture/extension.js" }
    });
  });
});
