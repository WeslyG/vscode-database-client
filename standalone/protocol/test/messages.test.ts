import { describe, expect, it } from "vitest";
import {
  createNotification,
  createRequest,
  createResponse,
  type EditorActiveChangedPayload,
  type EditorDocumentChangedPayload,
  type EditorSelectionChangedPayload,
  type EditorUiActivatePayload,
  type EditorUiSelectionPayload,
  type EditorUiDocumentPayload,
  type HostCommandDto,
  type HostExternalUriDto,
  type HostFileUriDto,
  type HostOutputChannelDto,
  type HostStatusBarItemDto,
  type HostTerminalDto,
  type HostTextDocumentDto,
  type HostTextEditorDto,
  type HostTreeNodeDto,
  type HostWebviewPanelDto,
  type InvokeTreeMenuCommandPayload,
  type OpenExternalUriPayload,
  type ProvideCodeLensesPayload,
  type ProvideCodeLensesResponse,
  type OutputChannelAppendPayload,
  type ProvideCompletionItemsPayload,
  type ProvideCompletionItemsResponse,
  type ProvideDocumentRangeFormattingEditsPayload,
  type ProvideDocumentRangeFormattingEditsResponse,
  type ProvideDocumentSymbolsPayload,
  type ProvideDocumentSymbolsResponse,
  type ProvideHoverPayload,
  type ProvideHoverResponse,
  type ResolveTreeChildrenPayload,
  type ResolveTreeChildrenResponse,
  type ShowTextDocumentPayload,
  type TerminalAppendPayload,
  type WebviewPostMessagePayload,
  type WebviewReceiveMessagePayload,
  type WebviewSetHtmlPayload,
  type WriteClipboardPayload
} from "../src";

describe("tree protocol DTOs", () => {
  it("supports typed tree resolve requests and responses", () => {
    const request = createRequest<ResolveTreeChildrenPayload>("tree.resolveChildren", {
      viewId: "activitybar.dbclient.sql",
      nodeId: "node-1"
    });

    const node: HostTreeNodeDto = {
      id: "node-2",
      label: "Local",
      description: "MySQL",
      collapsibleState: 1,
      command: { command: "dbclient.connection.open", title: "Open" }
    };

    const response = createResponse<ResolveTreeChildrenResponse>(request, {
      viewId: "activitybar.dbclient.sql",
      parentNodeId: "node-1",
      nodes: [node]
    });

    expect(response.payload?.nodes[0]).toMatchObject({
      id: "node-2",
      label: "Local",
      collapsibleState: 1,
      command: { command: "dbclient.connection.open" }
    });
  });

  it("supports typed webview create, html, and message payloads", () => {
    const panel: HostWebviewPanelDto = {
      panelId: "fixture.one:connect:1",
      viewType: "connect",
      title: "Connection",
      extensionId: "fixture.one",
      html: "<html></html>",
      localResourceRoots: ["C:/fixture/out/webview"]
    };

    const htmlPayload: WebviewSetHtmlPayload = {
      panelId: panel.panelId,
      html: "<script src=\"standalone-resource://fixture.one%3Aconnect%3A1/main.js\"></script>"
    };

    const postPayload: WebviewPostMessagePayload = {
      panelId: panel.panelId,
      message: { type: "syncState", content: { lang: "en" } }
    };

    const receiveRequest = createRequest<WebviewReceiveMessagePayload>("webview.receiveMessage", {
      panelId: panel.panelId,
      message: { type: "init" }
    });
    const response = createResponse(receiveRequest, { delivered: true });

    expect(panel).toMatchObject({ panelId: "fixture.one:connect:1", viewType: "connect" });
    expect(htmlPayload.html).toContain("standalone-resource://");
    expect(postPayload.message).toMatchObject({ type: "syncState" });
    expect(response).toMatchObject({ kind: "response", ok: true, payload: { delivered: true } });
  });

  it("supports typed file dialog URI DTOs", () => {
    const request = createRequest("dialog.showOpenDialog", { canSelectFiles: true });
    const dto: HostFileUriDto = {
      scheme: "file",
      fsPath: "C:/fixture/import.sql"
    };
    const response = createResponse<HostFileUriDto[] | null>(request, [dto]);

    expect(response.payload).toEqual([
      {
        scheme: "file",
        fsPath: "C:/fixture/import.sql"
      }
    ]);
  });

  it("supports typed text document and editor DTOs", () => {
    const document: HostTextDocumentDto = {
      id: "document-1",
      uri: "file:///C:/fixture/query.sql",
      fsPath: "C:/fixture/query.sql",
      fileName: "C:/fixture/query.sql",
      title: "query.sql",
      languageId: "sql",
      content: "select 1",
      isUntitled: false,
      version: 1
    };
    const request = createRequest<ShowTextDocumentPayload>("editor.showDocument", {
      document,
      viewColumn: 2,
      preserveFocus: true
    });
    const response = createResponse<HostTextEditorDto>(request, {
      id: "editor:document-1",
      document,
      viewColumn: 2,
      selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }
    });

    expect(response.payload).toEqual({
      id: "editor:document-1",
      document,
      viewColumn: 2,
      selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }
    });
  });

  it("supports typed editor lifecycle notifications", () => {
    const document: HostTextDocumentDto = {
      id: "document-1",
      uri: "file:///C:/fixture/query.sql",
      fsPath: "C:/fixture/query.sql",
      fileName: "C:/fixture/query.sql",
      title: "query.sql",
      languageId: "sql",
      content: "select 1",
      isUntitled: false,
      version: 1
    };
    const editor: HostTextEditorDto = {
      id: "editor:document-1",
      document,
      viewColumn: 1,
      selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } }
    };

    const opened = createNotification("editor.session.opened", editor);
    const activeChanged = createNotification<EditorActiveChangedPayload>("editor.active.changed", {
      editorId: editor.id,
      editor
    });
    const selectionChanged = createNotification<EditorSelectionChangedPayload>("editor.selection.changed", {
      editorId: editor.id,
      selection: { start: { line: 0, character: 7 }, end: { line: 0, character: 8 } }
    });
    const documentChanged = createNotification<EditorDocumentChangedPayload>("editor.document.changed", {
      documentId: document.id,
      version: 2,
      content: "select 2",
      changes: [{
        range: { start: { line: 0, character: 7 }, end: { line: 0, character: 8 } },
        rangeOffset: 7,
        rangeLength: 1,
        text: "2"
      }]
    });
    const uiActivate = createNotification<EditorUiActivatePayload>("editor.ui.activate", {
      editorId: editor.id
    });
    const uiSelection = createNotification<EditorUiSelectionPayload>("editor.ui.selection", {
      editorId: editor.id,
      selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }
    });
    const uiDocument = createNotification<EditorUiDocumentPayload>("editor.ui.document", {
      editorId: editor.id,
      documentId: document.id,
      content: "select 3"
    });

    expect(opened).toMatchObject({ group: "editor.session.opened", payload: editor });
    expect(activeChanged.payload.editor).toEqual(editor);
    expect(selectionChanged.payload.selection.end.character).toBe(8);
    expect(documentChanged.payload).toMatchObject({ documentId: document.id, version: 2, content: "select 2" });
    expect(uiActivate.payload.editorId).toBe(editor.id);
    expect(uiSelection.payload.selection.start).toEqual({ line: 0, character: 0 });
    expect(uiDocument.payload).toMatchObject({
      editorId: editor.id,
      documentId: document.id,
      content: "select 3"
    });
  });

  it("supports typed language provider request and response payloads", () => {
    const document: HostTextDocumentDto = {
      id: "document-1",
      uri: "file:///C:/fixture/query.sql",
      fsPath: "C:/fixture/query.sql",
      fileName: "C:/fixture/query.sql",
      title: "query.sql",
      languageId: "sql",
      content: "select 1",
      isUntitled: false,
      version: 1
    };

    const completionRequest = createRequest<ProvideCompletionItemsPayload>("language.provideCompletionItems", {
      document,
      position: { line: 0, character: 3 },
      context: { triggerKind: 1 }
    });
    const completionResponse = createResponse<ProvideCompletionItemsResponse>(completionRequest, {
      items: [{
        label: "select",
        kind: 13,
        detail: "SQL keyword",
        documentation: { value: "Select rows" },
        insertText: "select",
        sortText: "0001",
        filterText: "sel"
      }],
      isIncomplete: false
    });

    const hoverRequest = createRequest<ProvideHoverPayload>("language.provideHover", {
      document,
      position: { line: 0, character: 1 }
    });
    const hoverResponse = createResponse<ProvideHoverResponse>(hoverRequest, {
      hovers: [{ contents: [{ value: "SQL hover" }] }]
    });

    const codeLensesRequest = createRequest<ProvideCodeLensesPayload>("language.provideCodeLenses", {
      document
    });
    const codeLensesResponse = createResponse<ProvideCodeLensesResponse>(codeLensesRequest, {
      codeLenses: [{
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 8 } },
        command: { command: "dbclient.runQuery", title: "Run SQL", arguments: ["select 1"] }
      }]
    });

    const symbolsRequest = createRequest<ProvideDocumentSymbolsPayload>("language.provideDocumentSymbols", {
      document
    });
    const symbolsResponse = createResponse<ProvideDocumentSymbolsResponse>(symbolsRequest, {
      symbols: [{
        name: "query",
        detail: "fixture",
        kind: 11,
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 8 } },
        selectionRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } },
        children: []
      }]
    });

    const formattingRequest = createRequest<ProvideDocumentRangeFormattingEditsPayload>(
      "language.provideDocumentRangeFormattingEdits",
      {
        document,
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 8 } },
        options: { tabSize: 2, insertSpaces: true }
      }
    );
    const formattingResponse = createResponse<ProvideDocumentRangeFormattingEditsResponse>(formattingRequest, {
      edits: [{
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 8 } },
        newText: "SELECT 1"
      }]
    });

    expect(completionResponse.payload?.items[0].label).toBe("select");
    expect(hoverResponse.payload?.hovers[0].contents).toEqual([{ value: "SQL hover" }]);
    expect(codeLensesResponse.payload?.codeLenses[0].command).toMatchObject({
      command: "dbclient.runQuery",
      title: "Run SQL"
    });
    expect(symbolsResponse.payload?.symbols[0].name).toBe("query");
    expect(formattingResponse.payload?.edits[0].newText).toBe("SELECT 1");
  });

  it("supports typed external action DTOs", () => {
    const fileUri: HostExternalUriDto = {
      uri: "file:///C:/fixture/export.sql",
      scheme: "file",
      fsPath: "C:/fixture/export.sql"
    };
    const webUri: HostExternalUriDto = {
      uri: "https://example.com/docs",
      scheme: "https"
    };

    const openRequest = createRequest<OpenExternalUriPayload>("external.openUri", { uri: fileUri });
    const openResponse = createResponse<boolean>(openRequest, true);
    const externalRequest = createRequest<OpenExternalUriPayload>("external.openUri", { uri: webUri });
    const writeRequest = createRequest<WriteClipboardPayload>("external.writeClipboard", { text: "select 1" });
    const writeResponse = createResponse<boolean>(writeRequest, true);
    const readRequest = createRequest("external.readClipboard", {});
    const readResponse = createResponse<string>(readRequest, "select 1");

    expect(openResponse.payload).toBe(true);
    expect(externalRequest.payload.uri).toEqual(webUri);
    expect(writeResponse.payload).toBe(true);
    expect(readResponse.payload).toBe("select 1");
  });

  it("supports typed workbench feedback DTOs", () => {
    const command: HostCommandDto = {
      command: "fixture.feedback.status",
      title: "Feedback Status",
      arguments: ["clicked"]
    };
    const output: HostOutputChannelDto = {
      id: "fixture.one.output.1",
      name: "Feedback",
      extensionId: "fixture.one",
      visible: false
    };
    const outputAppend: OutputChannelAppendPayload = {
      id: output.id,
      name: output.name,
      value: "select 1\n"
    };
    const status: HostStatusBarItemDto = {
      id: "fixture.one.status.1",
      alignment: 1,
      priority: 100,
      text: "$(database) Ready",
      tooltip: "Run feedback command",
      command,
      visible: true
    };
    const terminal: HostTerminalDto = {
      id: "fixture.one.terminal.1",
      name: "Feedback Terminal",
      visible: true
    };
    const terminalAppend: TerminalAppendPayload = {
      id: terminal.id,
      name: terminal.name,
      value: "select 1"
    };

    const outputNotification = createNotification("workbench.output.create", output, "fixture.one");
    const appendNotification = createNotification("workbench.output.append", outputAppend, "fixture.one");
    const statusNotification = createNotification("workbench.statusBar.show", status, "fixture.one");
    const terminalNotification = createNotification("workbench.terminal.append", terminalAppend, "fixture.one");

    expect(outputNotification.payload).toEqual(output);
    expect(appendNotification.payload).toEqual(outputAppend);
    expect(statusNotification.payload).toEqual(status);
    expect(terminalNotification.payload).toEqual(terminalAppend);
  });

  it("supports invoking contributed tree menu commands", () => {
    const payload: InvokeTreeMenuCommandPayload = {
      viewId: "activitybar.dbclient.sql",
      nodeId: "node-1",
      command: "dbclient.connection.open",
      arguments: ["extra"]
    };

    const request = createRequest("tree.invokeMenuCommand", payload, "jry.dbclient");

    expect(request.payload).toEqual(payload);
    expect(request.extensionId).toBe("jry.dbclient");
  });
});
