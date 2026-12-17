import type { WebviewResourceResponse } from "@dbclient-standalone/protocol";

export type ReadWebviewResource = (uri: string) => Promise<WebviewResourceResponse>;

const STANDALONE_RESOURCE_PATTERN = /(["'])((?:standalone-resource:\/\/)[^"']+)\1/g;

// Connection icons arrive after the initial HTML, when rows are expanded or refreshed.
export async function prepareConnectionRows(message: unknown, readResource: ReadWebviewResource): Promise<unknown> {
  if (!message || typeof message !== "object" || !("type" in message) ||
      (message.type !== "rows" && message.type !== "children") ||
      !("rows" in message) || !Array.isArray(message.rows)) {
    return message;
  }

  const icons = new Map<string, Promise<string | undefined>>();
  const rows = await Promise.all(message.rows.map(async row => {
    const src = row?.iconSrc;
    if (typeof src !== "string" || !src.startsWith("standalone-resource://")) return row;
    if (!icons.has(src)) {
      // A missing or denied icon should not hide the entire branch.
      icons.set(src, readResource(src).then(({ mimeType, base64 }) =>
        mimeType.startsWith("image/") ? `data:${mimeType};base64,${base64}` : undefined
      ).catch(() => undefined));
    }
    return { ...row, iconSrc: await icons.get(src) };
  }));
  return { ...message, rows };
}

export async function prepareWebviewHtml(
  panelId: string,
  html: string,
  readResource: ReadWebviewResource
): Promise<string> {
  const replacements = new Map<string, string>();
  for (const match of html.matchAll(STANDALONE_RESOURCE_PATTERN)) {
    const uri = match[2];
    if (!replacements.has(uri)) {
      const resource = await readResource(uri);
      replacements.set(uri, `data:${resource.mimeType};base64,${resource.base64}`);
    }
  }

  let prepared = html.replace(STANDALONE_RESOURCE_PATTERN, (_full, quote: string, uri: string) => {
    return `${quote}${replacements.get(uri) ?? uri}${quote}`;
  });

  const runtime = `<script>${createWebviewRuntimeScript(panelId)}</script>`;
  if (prepared.includes("<head>")) {
    prepared = prepared.replace("<head>", `<head>${runtime}`);
  } else {
    prepared = `${runtime}${prepared}`;
  }

  return prepared;
}

export function createWebviewRuntimeScript(panelId: string): string {
  return `
(() => {
  const metadata = { panelId: ${JSON.stringify(panelId)} };
  let state;
  window.acquireVsCodeApi = function () {
    return {
      postMessage(message) {
        window.parent.postMessage({ source: "dbclient-standalone-webview", panelId: metadata.panelId, message }, "*");
      },
      getState() {
        return state;
      },
      setState(value) {
        state = value;
      }
    };
  };
})();
`;
}
