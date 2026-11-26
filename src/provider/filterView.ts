import * as vscode from "vscode";
import { DbTreeDataProvider } from "./treeDataProvider";

/**
 * A permanent filter box above the connection list.
 *
 * A TreeView cannot host an input, so the box is a webview view placed in the same
 * container, right above the tree. Typing filters as you go; there is no dialog to open
 * and no icon to press.
 */
export class FilterViewProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = "dbclient.filter";

    private view?: vscode.WebviewView;

    public resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = { enableScripts: true };
        view.webview.html = FilterViewProvider.html();

        view.webview.onDidReceiveMessage(async (message: { type?: string; value?: string }) => {
            if (message?.type === "filter") {
                await DbTreeDataProvider.setFilter(message.value || "");
            }
        });

        // the filter can also be cleared from the command palette
        DbTreeDataProvider.onFilterChanged((text) => {
            void view.webview.postMessage({ type: "filter", value: text });
        });
    }

    private static html(): string {
        const nonce = Math.random().toString(36).slice(2);
        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  html, body {
    margin: 0;
    padding: 0;
    background: transparent;
  }
  body {
    /* the view header already separates it from the tree: keep the box tight against it */
    padding: 0 6px 4px;
  }
  .box {
    position: relative;
    display: flex;
    align-items: center;
  }
  input {
    width: 100%;
    height: 22px;
    box-sizing: border-box;
    padding: 0 22px 0 6px;
    font-family: var(--vscode-font-family);
    font-size: 12px;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, transparent);
    border-radius: 2px;
    outline: none;
  }
  input::placeholder {
    color: var(--vscode-input-placeholderForeground);
  }
  input:focus {
    border-color: var(--vscode-focusBorder);
  }
  input::-webkit-search-cancel-button {
    display: none;
  }
  .clear {
    position: absolute;
    right: 2px;
    top: 50%;
    transform: translateY(-50%);
    width: 18px;
    height: 18px;
    display: none;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: var(--vscode-input-foreground);
    opacity: 0.7;
    cursor: pointer;
    font-size: 13px;
    line-height: 1;
  }
  .clear:hover {
    opacity: 1;
    background: var(--vscode-toolbar-hoverBackground, rgba(90, 93, 94, 0.31));
  }
  .clear--shown {
    display: flex;
  }
</style>
</head>
<body>
  <div class="box">
    <input id="q" type="search" placeholder="Filter connections" aria-label="Filter connections" spellcheck="false" autocomplete="off">
    <button id="clear" class="clear" type="button" title="Clear">&#10005;</button>
  </div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const input = document.getElementById("q");
  const clear = document.getElementById("clear");
  let timer = null;

  function send(value) {
    vscode.postMessage({ type: "filter", value });
  }

  function sync() {
    clear.classList.toggle("clear--shown", input.value.length > 0);
  }

  input.addEventListener("input", () => {
    sync();
    clearTimeout(timer);
    // a keystroke should not rebuild the tree on every character
    timer = setTimeout(() => send(input.value), 120);
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      input.value = "";
      sync();
      clearTimeout(timer);
      send("");
    }
  });

  clear.addEventListener("click", () => {
    input.value = "";
    sync();
    input.focus();
    clearTimeout(timer);
    send("");
  });

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (message && message.type === "filter" && typeof message.value === "string") {
      if (input.value !== message.value) {
        input.value = message.value;
        sync();
      }
    }
  });

  input.focus();
</script>
</body>
</html>`;
    }
}
