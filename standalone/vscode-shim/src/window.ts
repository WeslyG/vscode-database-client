import {
  createRequest,
  type HostFileUriDto,
  type HostMessageGroup,
  type HostProgressDto,
  type HostRequest,
  type HostTextEditorDto,
  type ShowTextDocumentPayload
} from "@dbclient-standalone/protocol";
import { Buffer } from "node:buffer";
import { EditorSessionRegistry } from "./editorSessions.js";
import {
  isStandaloneTextDocument,
  selectionFromRangeDto,
  textDocumentFromDto,
  textDocumentToDto,
  type StandaloneTextDocument
} from "./textDocument.js";
import { Disposable, EventEmitter, Uri } from "./types.js";
import {
  createOutputChannelApi,
  createStatusBarItemApi,
  createVirtualTerminalApi
} from "./workbenchFeedback.js";

export interface WebviewPanelBridgeRegistration {
  panelId: string;
  viewType: string;
  title: string;
  extensionId?: string;
  extensionPath: string;
  localResourceRoots?: string[];
}

export interface WebviewViewBridgeRegistration extends WebviewPanelBridgeRegistration {
  viewId: string;
}

export interface HostBridge {
  request<TResponse>(request: HostRequest): Promise<TResponse>;
  notify(group: HostMessageGroup, payload: unknown, extensionId?: string): void;
  registerTreeView?(viewId: string, treeOptions: unknown, extensionId?: string): void;
  registerWebviewPanel?(panel: WebviewPanelBridgeRegistration, receiveMessage: (message: unknown) => void): void;
  setWebviewHtml?(panelId: string, html: string, extensionId?: string): void;
  postWebviewMessage?(panelId: string, message: unknown, extensionId?: string): Promise<boolean>;
  disposeWebviewPanel?(panelId: string, extensionId?: string): void;
  registerWebviewView?(view: WebviewViewBridgeRegistration, receiveMessage: (message: unknown) => void): void;
  setWebviewViewHtml?(panelId: string, html: string, extensionId?: string): void;
  postWebviewViewMessage?(panelId: string, message: unknown, extensionId?: string): Promise<boolean>;
  disposeWebviewView?(panelId: string, extensionId?: string): void;
}

export interface WindowApiOptions {
  extensionId: string;
  extensionPath: string;
  bridge: HostBridge;
  editorSessionRegistry?: EditorSessionRegistry;
}

function fileDtoToUri(value: HostFileUriDto): Uri {
  return Uri.file(value.fsPath);
}

function isHostFileUriDto(value: unknown): value is HostFileUriDto {
  return Boolean(
    value &&
    typeof value === "object" &&
    (value as HostFileUriDto).scheme === "file" &&
    typeof (value as HostFileUriDto).fsPath === "string"
  );
}

function materializeOpenDialogResponse(value: HostFileUriDto[] | null | undefined): Uri[] | undefined {
  if (value == null) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.filter(isHostFileUriDto).map(fileDtoToUri);
}

function materializeSaveDialogResponse(value: HostFileUriDto | null | undefined): Uri | undefined {
  if (!isHostFileUriDto(value)) {
    return undefined;
  }
  return fileDtoToUri(value);
}

function normalizeCancellationResponse<T>(value: T | null | undefined): T | undefined {
  return value == null ? undefined : value;
}

function normalizeLocalResourceRoots(panelOptions: unknown, extensionPath: string): string[] {
  const roots = panelOptions && typeof panelOptions === "object"
    ? (panelOptions as { localResourceRoots?: unknown }).localResourceRoots
    : undefined;
  if (!Array.isArray(roots)) {
    return [normalizeFsPath(extensionPath)];
  }
  return roots.flatMap((root) => {
    const normalized = normalizeLocalResourceRoot(root);
    return normalized ? [normalized] : [];
  });
}

function normalizeWebviewViewLocalResourceRoots(providerOptions: unknown, extensionPath: string): string[] {
  const webviewOptions = providerOptions && typeof providerOptions === "object"
    ? (providerOptions as { webviewOptions?: unknown }).webviewOptions
    : undefined;
  return normalizeLocalResourceRoots(webviewOptions ?? providerOptions, extensionPath);
}

function normalizeLocalResourceRoot(root: unknown): string | undefined {
  if (root instanceof Uri) {
    return root.scheme === "file" ? normalizeFsPath(root.fsPath) : undefined;
  }
  if (root && typeof root === "object") {
    const value = root as { scheme?: unknown; fsPath?: unknown };
    if ((value.scheme === undefined || value.scheme === "file") && typeof value.fsPath === "string") {
      return normalizeFsPath(value.fsPath);
    }
  }
  return typeof root === "string" ? normalizeFsPath(root) : undefined;
}

function createCancellationToken() {
  const emitter = new EventEmitter<unknown>();
  return {
    token: {
      isCancellationRequested: false,
      onCancellationRequested: emitter.event
    },
    dispose: () => emitter.dispose()
  };
}

function normalizeProgressOptions(id: string, options: unknown): HostProgressDto {
  const value = options && typeof options === "object" ? options as Record<string, unknown> : {};
  return {
    id,
    ...(typeof value.title === "string" ? { title: value.title } : {}),
    ...(typeof value.location === "number" ? { location: value.location } : {}),
    ...(typeof value.cancellable === "boolean" ? { cancellable: value.cancellable } : {})
  };
}

function normalizeProgressReport(id: string, report: unknown): HostProgressDto {
  const value = report && typeof report === "object" ? report as Record<string, unknown> : {};
  return {
    id,
    ...(typeof value.message === "string" ? { message: value.message } : {}),
    ...(typeof value.increment === "number" ? { increment: value.increment } : {})
  };
}

function normalizeFsPath(value: string): string {
  const normalized = value.replace(/\\/g, "/");
  if (normalized === "/" || /^[A-Za-z]:\/?$/.test(normalized)) {
    return normalized;
  }
  return normalized.replace(/\/+$/, "");
}

function materializeTextDocument(value: unknown): StandaloneTextDocument {
  if (isStandaloneTextDocument(value)) {
    return value;
  }
  if (value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string") {
    return textDocumentFromDto(value as never);
  }
  throw new Error("showTextDocument expects a standalone text document");
}

function normalizeShowTextDocumentOptions(
  viewColumnOrOptions: unknown,
  preserveFocus?: boolean
): { viewColumn?: number; preserveFocus?: boolean } {
  if (typeof viewColumnOrOptions === "number") {
    return { viewColumn: viewColumnOrOptions, preserveFocus };
  }
  if (viewColumnOrOptions && typeof viewColumnOrOptions === "object") {
    const options = viewColumnOrOptions as { viewColumn?: unknown; preserveFocus?: unknown };
    return {
      viewColumn: typeof options.viewColumn === "number" ? options.viewColumn : undefined,
      preserveFocus: typeof options.preserveFocus === "boolean" ? options.preserveFocus : undefined
    };
  }
  return { preserveFocus };
}

export function createWindowApi(options: WindowApiOptions) {
  const editorSessionRegistry = options.editorSessionRegistry ?? new EditorSessionRegistry({
    notify: (group, payload) => options.bridge.notify(group, payload)
  });
  const treeCollapseEmitter = new EventEmitter<{ element: unknown }>();
  const treeExpandEmitter = new EventEmitter<{ element: unknown }>();
  let activeTerminal: unknown;
  let nextDecorationTypeId = 1;
  let nextProgressId = 1;

  return {
    get activeTextEditor() {
      return editorSessionRegistry.activeTextEditor;
    },
    get activeTerminal() {
      return activeTerminal;
    },
    onDidChangeActiveTextEditor: editorSessionRegistry.onDidChangeActiveTextEditor,
    onDidChangeTextEditorSelection: editorSessionRegistry.onDidChangeTextEditorSelection,

    createTextEditorDecorationType(decorationOptions: unknown) {
      return {
        key: `${options.extensionId}.decoration.${nextDecorationTypeId++}`,
        decorationOptions,
        dispose: () => undefined
      };
    },

    createTreeView(viewId: string, treeOptions: unknown) {
      const provider = (treeOptions as { treeDataProvider?: { onDidChangeTreeData?: (listener: (element?: unknown) => void) => { dispose(): void } } } | undefined)?.treeDataProvider;
      const refreshSubscription = typeof provider?.onDidChangeTreeData === "function"
        ? provider.onDidChangeTreeData(() => {
            options.bridge.notify("tree.refresh", { viewId }, options.extensionId);
          })
        : undefined;

      if (options.bridge.registerTreeView) {
        options.bridge.registerTreeView(viewId, treeOptions, options.extensionId);
      } else {
        options.bridge.notify("tree.create", { viewId }, options.extensionId);
      }

      return {
        onDidCollapseElement: treeCollapseEmitter.event,
        onDidExpandElement: treeExpandEmitter.event,
        reveal: (element: unknown) =>
          options.bridge.notify("tree.invokeItemCommand", { viewId, element, reveal: true }, options.extensionId),
        dispose: () => {
          refreshSubscription?.dispose();
          options.bridge.notify("tree.refresh", { viewId, disposed: true }, options.extensionId);
        }
      };
    },

    createWebviewPanel(viewType: string, title: string, showOptions: unknown, panelOptions: unknown) {
      const panelId = `${options.extensionId}:${viewType}:${Date.now()}`;
      const htmlState = { value: "" };
      const messageEmitter = new EventEmitter<unknown>();
      const disposeEmitter = new EventEmitter<unknown>();
      const localResourceRoots = normalizeLocalResourceRoots(panelOptions, options.extensionPath);
      const registration: WebviewPanelBridgeRegistration = {
        panelId,
        viewType,
        title,
        extensionId: options.extensionId,
        extensionPath: options.extensionPath,
        localResourceRoots
      };

      if (options.bridge.registerWebviewPanel) {
        options.bridge.registerWebviewPanel(registration, (message) => messageEmitter.fire(message));
      } else {
        options.bridge.notify(
          "webview.create",
          { panelId, viewType, title, showOptions, panelOptions, extensionPath: options.extensionPath, localResourceRoots },
          options.extensionId
        );
      }

      return {
        viewType,
        title,
        visible: true,
        webview: {
          cspSource: "standalone-resource:",
          get html() {
            return htmlState.value;
          },
          set html(value: string) {
            htmlState.value = value;
            if (options.bridge.setWebviewHtml) {
              options.bridge.setWebviewHtml(panelId, value, options.extensionId);
            } else {
              options.bridge.notify("webview.setHtml", { panelId, html: value }, options.extensionId);
            }
          },
          postMessage(message: unknown) {
            if (options.bridge.postWebviewMessage) {
              return options.bridge.postWebviewMessage(panelId, message, options.extensionId);
            }
            return options.bridge.request<boolean>(
              createRequest("webview.postMessage", { panelId, message }, options.extensionId)
            );
          },
          onDidReceiveMessage: messageEmitter.event,
          asWebviewUri(uri: Uri) {
            return Uri.parse(
              `standalone-resource://${encodeURIComponent(panelId)}/${Buffer.from(uri.fsPath, "utf8").toString("base64url")}`
            );
          }
        },
        onDidDispose: disposeEmitter.event,
        reveal() {
          options.bridge.notify(
            "webview.create",
            { panelId, viewType, title, reveal: true, extensionPath: options.extensionPath, localResourceRoots },
            options.extensionId
          );
        },
        dispose() {
          options.bridge.disposeWebviewPanel?.(panelId, options.extensionId);
          options.bridge.notify("webview.setHtml", { panelId, html: "" }, options.extensionId);
          disposeEmitter.fire(undefined);
          messageEmitter.dispose();
          disposeEmitter.dispose();
        }
      };
    },

    registerWebviewViewProvider(viewId: string, provider: {
      resolveWebviewView?: (view: unknown, context: unknown, token: unknown) => unknown;
    }, providerOptions?: unknown) {
      const panelId = `${options.extensionId}:webviewView:${viewId}`;
      const htmlState = { value: "" };
      const messageEmitter = new EventEmitter<unknown>();
      const disposeEmitter = new EventEmitter<unknown>();
      const visibilityEmitter = new EventEmitter<unknown>();
      const cancellation = createCancellationToken();
      const localResourceRoots = normalizeWebviewViewLocalResourceRoots(providerOptions, options.extensionPath);
      const registration: WebviewViewBridgeRegistration = {
        panelId,
        viewId,
        viewType: viewId,
        title: viewId,
        extensionId: options.extensionId,
        extensionPath: options.extensionPath,
        localResourceRoots
      };

      if (options.bridge.registerWebviewView) {
        options.bridge.registerWebviewView(registration, (message) => messageEmitter.fire(message));
      } else {
        options.bridge.notify("webviewView.create", { ...registration, html: "" }, options.extensionId);
      }

      const view = {
        viewType: viewId,
        title: viewId,
        visible: true,
        webview: {
          cspSource: "standalone-resource:",
          get html() {
            return htmlState.value;
          },
          set html(value: string) {
            htmlState.value = value;
            if (options.bridge.setWebviewViewHtml) {
              options.bridge.setWebviewViewHtml(panelId, value, options.extensionId);
            } else {
              options.bridge.notify("webviewView.setHtml", { panelId, html: value }, options.extensionId);
            }
          },
          postMessage(message: unknown) {
            if (options.bridge.postWebviewViewMessage) {
              return options.bridge.postWebviewViewMessage(panelId, message, options.extensionId);
            }
            options.bridge.notify("webviewView.postMessage", { panelId, message }, options.extensionId);
            return Promise.resolve(true);
          },
          onDidReceiveMessage: messageEmitter.event,
          asWebviewUri(uri: Uri) {
            return Uri.parse(
              `standalone-resource://${encodeURIComponent(panelId)}/${Buffer.from(uri.fsPath, "utf8").toString("base64url")}`
            );
          }
        },
        onDidDispose: disposeEmitter.event,
        onDidChangeVisibility: visibilityEmitter.event,
        show() {
          visibilityEmitter.fire({ visible: true });
          options.bridge.notify("webviewView.create", { ...registration, html: htmlState.value, reveal: true }, options.extensionId);
        }
      };

      void Promise.resolve(provider.resolveWebviewView?.(view, { state: undefined }, cancellation.token));

      return new Disposable(() => {
        options.bridge.disposeWebviewView?.(panelId, options.extensionId);
        options.bridge.notify("webviewView.setHtml", { panelId, html: "" }, options.extensionId);
        disposeEmitter.fire(undefined);
        messageEmitter.dispose();
        disposeEmitter.dispose();
        visibilityEmitter.dispose();
        cancellation.dispose();
      });
    },

    async showInformationMessage(message: string, ...items: string[]) {
      const response = await options.bridge.request<string | null | undefined>(
        createRequest("notification.show", { level: "info", message, items }, options.extensionId)
      );
      return normalizeCancellationResponse(response);
    },

    async showWarningMessage(message: string, ...items: string[]) {
      const response = await options.bridge.request<string | null | undefined>(
        createRequest("notification.show", { level: "warning", message, items }, options.extensionId)
      );
      return normalizeCancellationResponse(response);
    },

    async showErrorMessage(message: string, ...items: string[]) {
      const response = await options.bridge.request<string | null | undefined>(
        createRequest("notification.show", { level: "error", message, items }, options.extensionId)
      );
      return normalizeCancellationResponse(response);
    },

    async showInputBox(inputOptions: unknown) {
      const response = await options.bridge.request<string | null | undefined>(
        createRequest("dialog.showInputBox", inputOptions, options.extensionId)
      );
      return normalizeCancellationResponse(response);
    },

    async showQuickPick(items: unknown, quickPickOptions?: unknown) {
      const response = await options.bridge.request<unknown>(
        createRequest("dialog.showQuickPick", { items, quickPickOptions }, options.extensionId)
      );
      return normalizeCancellationResponse(response);
    },

    async showOpenDialog(openDialogOptions: unknown) {
      const response = await options.bridge.request<HostFileUriDto[] | null>(
        createRequest("dialog.showOpenDialog", openDialogOptions, options.extensionId)
      );
      return materializeOpenDialogResponse(response);
    },

    async showSaveDialog(saveDialogOptions: unknown) {
      const response = await options.bridge.request<HostFileUriDto | null>(
        createRequest("dialog.showOpenDialog", { ...(saveDialogOptions as object), save: true }, options.extensionId)
      );
      return materializeSaveDialogResponse(response);
    },

    async showTextDocument(document: unknown, viewColumnOrOptions?: unknown, preserveFocus?: boolean) {
      const textDocument = materializeTextDocument(document);
      const showOptions = normalizeShowTextDocumentOptions(viewColumnOrOptions, preserveFocus);
      const payload: ShowTextDocumentPayload = {
        document: textDocumentToDto(textDocument),
        ...(showOptions.viewColumn !== undefined ? { viewColumn: showOptions.viewColumn } : {}),
        ...(showOptions.preserveFocus !== undefined ? { preserveFocus: showOptions.preserveFocus } : {})
      };
      const response = await options.bridge.request<HostTextEditorDto>(
        createRequest("editor.showDocument", payload, options.extensionId)
      );
      const editor = editorSessionRegistry.openOrShowDocument(textDocument, {
        viewColumn: response?.viewColumn ?? showOptions.viewColumn,
        preserveFocus: showOptions.preserveFocus
      });
      if (response?.selection) {
        editorSessionRegistry.setSelection(editor.id, selectionFromRangeDto(response.selection), "ui");
      }
      return editor;
    },

    createOutputChannel(name: string) {
      return createOutputChannelApi(options.extensionId, options.bridge, name);
    },

    createStatusBarItem(alignment?: unknown, priority?: unknown) {
      return createStatusBarItemApi(options.extensionId, options.bridge, alignment, priority);
    },

    createTerminal(nameOrOptions?: unknown) {
      const terminal = createVirtualTerminalApi(options.extensionId, options.bridge, nameOrOptions, (shownTerminal) => {
        activeTerminal = shownTerminal;
      });
      activeTerminal = terminal;
      return terminal;
    },

    async withProgress(optionsValue: unknown, task: (progress: { report(value: unknown): void }, token: unknown) => unknown) {
      const progressId = `${options.extensionId}:progress:${nextProgressId++}`;
      const cancellation = createCancellationToken();
      const progress = {
        report(value: unknown) {
          options.bridge.notify("workbench.progress.report", normalizeProgressReport(progressId, value), options.extensionId);
        }
      };

      options.bridge.notify("workbench.progress.start", normalizeProgressOptions(progressId, optionsValue), options.extensionId);
      try {
        return await Promise.resolve(task(progress, cancellation.token));
      } finally {
        options.bridge.notify("workbench.progress.end", { id: progressId }, options.extensionId);
        cancellation.dispose();
      }
    },

    __fireActiveTextEditor(editor: unknown) {
      const editorId = editor && typeof editor === "object" ? (editor as { id?: unknown }).id : undefined;
      if (typeof editorId === "string") {
        editorSessionRegistry.activateEditor(editorId, "host");
      }
    },

    __fireTextEditorSelection(event: unknown) {
      const value = event && typeof event === "object" ? event as {
        textEditor?: { id?: unknown };
        selection?: { start?: unknown; end?: unknown };
      } : undefined;
      if (typeof value?.textEditor?.id === "string" && value.selection?.start && value.selection.end) {
        editorSessionRegistry.setSelection(value.textEditor.id, value.selection as never, "host");
      }
    }
  };
}
