// Every webview page has to carry a content security policy: VS Code warned on each one that
// had none, and a page without one will run whatever a database happens to return.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { requireTs, vscodeStub, root } = require("./testSetup");

const channel = { lines: [], appendLine(line) { this.lines.push(line); }, show() {}, dispose() {} };
vscodeStub.window.createOutputChannel = () => channel;
vscodeStub.workspace.getConfiguration = () => ({ get: (key, fallback) => (key === "logLevel" ? "debug" : fallback), update: async () => undefined });
requireTs("src/provider/treeDataProvider.ts");
const { Global } = requireTs("src/common/global.ts");
Global.context = {
    globalState: { get: (key, fallback) => fallback, update: async () => undefined },
    workspaceState: { get: (key, fallback) => fallback, update: async () => undefined },
    extensionUri: { fsPath: root },
    subscriptions: [],
    globalStorageUri: { fsPath: "/tmp/x" },
};
const { ViewManager } = requireTs("src/common/viewManager.ts");

// a webview as far as buildPath is concerned
const webview = {
    cspSource: "https://*.vscode-cdn.net",
    asWebviewUri: (uri) => `https://cdn/out${uri.fsPath}`,
};
const buildPath = (html) => ViewManager["buildPath"](html, webview, path.join(root, "out", "webview"));

const page = (name) => fs.readFileSync(path.join(root, "out", "webview", `${name}.html`), "utf8");

// --- every page gets a policy, and every script tag carries its nonce
for (const name of ["result", "app", "queryWorkspace"]) {
    const html = buildPath(page(name));
    assert.match(html, /<meta http-equiv="Content-Security-Policy" content="[^"]*default-src 'none'/, `${name}: the policy is in the head`);
    const nonce = /script-src 'nonce-([a-z0-9]+)'/.exec(html)?.[1];
    assert.ok(nonce, `${name}: scripts are allowed by a nonce`);
    assert.match(html, /style-src 'unsafe-inline' https:\/\/\*\.vscode-cdn\.net/, `${name}: Vue's injected styles are allowed`);
    assert.match(html, /font-src https:\/\/\*\.vscode-cdn\.net data:/, `${name}: the codicon font is allowed`);
    assert.doesNotMatch(html, /'unsafe-eval'/, `${name}: eval stays forbidden`);
    const scripts = html.match(/<script\b[^>]*>/g) || [];
    assert.ok(scripts.length > 0, `${name}: the page has scripts`);
    for (const tag of scripts) {
        assert.ok(tag.includes(`nonce="${nonce}"`), `${name}: script without the page nonce: ${tag}`);
    }
    assert.ok(html.includes("https://cdn/out"), `${name}: local files point at the webview origin`);
}

// --- a page that already declares a policy is not given a second one: two policies intersect
// and the stricter silently wins, which is how a page breaks without a message
{
    const html = buildPath(`<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'"></head><body><script src="a.js"></script></body>`);
    assert.strictEqual((html.match(/Content-Security-Policy/g) || []).length, 1, "one policy, not two");
    assert.match(html, /script src="https:\/\/cdn\/out[^"]*a\.js"/, "and the file is still rewritten");
}

// --- the panel list page has carried its own nonce policy for a while; it is the pattern
{
    const list = fs.readFileSync(path.join(root, "src", "provider", "connectionListView.ts"), "utf8");
    assert.match(list, /script-src 'nonce-\$\{nonce\}'/, "the list page keeps its nonce policy");
    assert.match(list, /<script nonce="\$\{nonce\}" src=/, "with the nonce on the script tag");
}

// --- the handshake is logged, so a page that never runs is visible in the log
{
    const viewManager = fs.readFileSync(path.join(root, "src", "common", "viewManager.ts"), "utf8");
    assert.match(viewManager, /webview \$\{panel\.viewType\}: init received/, "a page that boots says so in the log");
    assert.match(viewManager, /content security policy applied/, "and so does a page that is built");
}

// --- nothing in the webview sources compiles templates at runtime (that would need eval)
{
    const vueFiles = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (/\.(vue|js|ts)$/.test(entry.name)) {
                vueFiles.push(full);
            }
        }
    };
    walk(path.join(root, "src", "vue"));
    const runtimeTemplates = vueFiles.filter((file) => /^\s*template:\s*[`"']/m.test(fs.readFileSync(file, "utf8")));
    assert.deepStrictEqual(runtimeTemplates, [], "no component uses a template string, so no eval is needed");
}

console.log("webviewCsp: every page carries a nonce policy, one policy per page, and no runtime template compilation");
