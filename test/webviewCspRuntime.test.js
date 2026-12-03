// The content security policy on the webview pages is only proven by a browser: a policy that is
// too strict leaves a blank panel and nothing in the extension log. This test loads the real built
// pages, with the real policy buildPath injects, in headless Chrome and looks at what rendered.
//
// The pages normally talk to the extension host; here the host is absent, so the app page gets the
// one message it needs to show a route, and the other two render on their own.
const assert = require("assert");
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { requireTs, vscodeStub, root } = require("./testSetup");

const CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
];
const chrome = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
if (!chrome) {
    console.log("webviewCspRuntime: skipped, no Chrome/Chromium on this machine");
    process.exit(0);
}

// --- build the pages the way the extension does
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

const contextPath = path.join(root, "out", "webview");
const harnessDir = path.join(contextPath, "__csp_runtime");
const profileDir = path.join(require("os").tmpdir(), "dsh-csp-chrome-profile");
fs.mkdirSync(harnessDir, { recursive: true });

// a webview as buildPath sees it; file: instead of the webview origin, because the page is opened
// from disk. The policy shape is the production one, only the source differs.
const webview = { cspSource: "file:", asWebviewUri: (uri) => ({ toString: () => `file://${uri.fsPath}` }) };

const nonceOf = (html) => /script-src 'nonce-([a-z0-9]+)'/.exec(html)?.[1];
const buildPage = (page, drive) => {
    const html = ViewManager["buildPath"](fs.readFileSync(path.join(contextPath, `${page}.html`), "utf8"), webview, contextPath);
    // buildPath rewrites relative paths against the webview origin; on disk the harness file sits
    // one level deeper, so point them back at the real directory
    let out = html.replace(/file:\/\/[^"]*\/out\/webview\//g, `file://${contextPath}/`);
    const nonce = nonceOf(out);
    assert.ok(nonce, `${page}: the page has a nonce policy`);
    if (drive) {
        // the only thing the page is missing is the message the extension host would send
        out = out.replace("</head>", `<script nonce="${nonce}">${drive}</script></head>`);
    }
    const file = path.join(harnessDir, `${page}${drive ? "-driven" : ""}.html`);
    fs.writeFileSync(file, out);
    return file;
};

// --- the wide result: the page gets a DATA message with 200 fields, the way the extension sends
// one, and has to open readable and expand on demand
const wideResultDriver = (fields, action) => {
    const names = Array.from({ length: fields }, (_, index) => ({ name: `field_${index}` }));
    const row = Object.fromEntries(names.map((field) => [field.name, field.name]));
    const payload = {
        fields: names,
        data: [row],
        sql: "db('demo').collection('items').find({})",
        costTime: 7,
        tableCount: 0,
        dbType: "MongoDB",
        columnList: [],
    };
    return `
function harnessReport(phase) {
  var element = document.getElementById('harness-report');
  if (!element) { element = document.createElement('div'); element.id = 'harness-report'; document.body.appendChild(element); }
  var titles = {};
  Array.prototype.forEach.call(document.querySelectorAll('.vxe-header--column .column-name'), function (node) {
    var text = (node.textContent || '').trim();
    if (text) { titles[text] = true; }
  });
  var hint = document.querySelector('.columns-hint');
  element.setAttribute('data-columns-' + phase, String(Object.keys(titles).length));
  element.setAttribute('data-hint-' + phase, hint ? hint.textContent.replace(/\\s+/g, ' ').trim() : 'absent');
}
setTimeout(function () {
  window.postMessage({ type: 'DATA', content: ${JSON.stringify(payload)} }, '*');
  setTimeout(function () {
    harnessReport('before');
    ${action === "showAll" ? `var button = Array.prototype.slice.call(document.querySelectorAll('button')).find(function (candidate) { return candidate.textContent.trim() === 'Show all'; });
    if (button) { button.click(); }
    setTimeout(function () { harnessReport('after'); }, 800);` : ""}
  }, 1200);
}, 400);`;
};

const reportOf = (dom) => {
    const match = /<div id="harness-report"([^>]*)>/.exec(dom);
    assert.ok(match, "the harness report is in the dom");
    const attributes = {};
    for (const [, name, value] of match[1].matchAll(/(data-[a-z-]+)="([^"]*)"/g)) {
        attributes[name] = value;
    }
    return attributes;
};

const load = (file) => {
    const dom = path.join(harnessDir, `${path.basename(file, ".html")}.dom`);
    const log = path.join(harnessDir, `${path.basename(file, ".html")}.log`);
    try {
        execFileSync(chrome, [
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--allow-file-access-from-files",
            `--user-data-dir=${profileDir}`,
            "--virtual-time-budget=4000",
            "--enable-logging=stderr",
            "--v=0",
            "--dump-dom",
            `file://${file}`,
        ], { stdio: ["ignore", fs.openSync(dom, "w"), fs.openSync(log, "w")], timeout: 60000 });
    } catch (error) {
        assert.fail(`chrome could not load ${path.basename(file)}: ${error.message}`);
    }
    return { dom: fs.readFileSync(dom, "utf8"), log: fs.readFileSync(log, "utf8") };
};

// the rendered text of the page, with the injected styles and the bundles removed
const visibleText = (dom) => dom
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Chrome words a blocked load as "violates the following Content Security Policy directive"
const refusals = (log) => (log.match(/(?:violates the following Content Security Policy directive|Refused to [^\n]*)/g) || []);
const crashes = (log) => (log.match(/(?:Uncaught \w+|SyntaxError:)[^\n]*/g) || []);

try {
    // --- the result page: a grid and its toolbar
    {
        const { dom, log } = load(buildPage("result"));
        assert.deepStrictEqual(refusals(log), [], `result: the policy blocks nothing the page needs`);
        assert.deepStrictEqual(crashes(log), [], "result: no script error");
        const text = visibleText(dom);
        assert.deepStrictEqual(log.match(/\[intlify\][^"\n]*/g) || [], [], "result: no vue-i18n warning about a missing key");
        assert.match(text, /Run/, "result: the toolbar rendered");
        assert.match(text, /Export/, "result: the toolbar is complete");
        assert.ok(text.length > 40, `result: the page has content (${text.length} chars)`);
    }

    // --- the query workspace: an editor, a run button and a grid
    {
        const { dom, log } = load(buildPage("queryWorkspace"));
        assert.deepStrictEqual(refusals(log), [], "queryWorkspace: the policy blocks nothing the page needs");
        assert.deepStrictEqual(crashes(log), [], "queryWorkspace: no script error");
        const text = visibleText(dom);
        assert.match(text, /Run/, "queryWorkspace: the run button rendered");
        assert.match(text, /Cost/, "queryWorkspace: the cost line rendered");
    }

    // --- the connect page: it waits for a route from the host, so the harness sends one
    {
        const drive = "setTimeout(function () { window.postMessage({ type: 'route', content: 'connect' }, '*') }, 300);";
        const { dom, log } = load(buildPage("app", drive));
        assert.deepStrictEqual(refusals(log), [], "app: the policy blocks nothing the page needs");
        assert.deepStrictEqual(crashes(log), [], "app: no script error");
        const text = visibleText(dom);
        assert.deepStrictEqual(log.match(/\[intlify\][^"\n]*/g) || [], [], "app: no vue-i18n warning about a missing key");
        assert.match(text, /Connection Name|Database Type|Host|Port/, "app: the connection form rendered");
        assert.ok(text.length > 200, `app: the form has content (${text.length} chars)`);
    }

    // --- the Redis key page: a hash read by the connector has to arrive as rows the page can draw
    {
        const detail = {
            res: {
                content: [{ key: "name", value: "Ada" }, { key: "role", value: "admin" }],
                type: "hash",
                name: "user",
                ttl: 300,
            },
        };
        const drive = `setTimeout(function () {
  window.postMessage({ type: 'route', content: 'keyView' }, '*');
  setTimeout(function () { window.postMessage({ type: 'detail', content: ${JSON.stringify(detail)} }, '*'); }, 400);
}, 300);`;
        const { dom, log } = load(buildPage("app", drive));
        assert.deepStrictEqual(refusals(log), [], "redis key page: the policy blocks nothing");
        assert.deepStrictEqual(crashes(log), [], "redis key page: no script error");
        const text = visibleText(dom);
        assert.match(text, /hash/, "redis key page: the type badge is drawn");
        assert.match(text, /Ada/, "redis key page: a hash row is drawn");
        assert.match(text, /admin/, "redis key page: the whole hash is drawn");
    }

    // --- a result with two hundred fields opens with thirty columns and says so, then expands
    {
        const { dom, log } = load(buildPage("result", wideResultDriver(200, "showAll")));
        assert.deepStrictEqual(refusals(log), [], "wide result: the policy blocks nothing");
        const report = reportOf(dom);
        assert.strictEqual(report["data-columns-before"], "30", `wide result: thirty columns drawn (${report["data-columns-before"]})`);
        assert.match(report["data-hint-before"], /Showing 30 of 200 columns/, `wide result: the page says how much is hidden (${report["data-hint-before"]})`);
        assert.strictEqual(report["data-columns-after"], "200", "wide result: every column is drawn after Show all");
        assert.strictEqual(report["data-hint-after"], "absent", "wide result: nothing is hidden after Show all");
    }

    // --- and a result that fits is drawn whole, with no hint at all
    {
        const { dom, log } = load(buildPage("result", wideResultDriver(12)));
        assert.deepStrictEqual(refusals(log), [], "small result: the policy blocks nothing");
        const report = reportOf(dom);
        assert.strictEqual(report["data-columns-before"], "12", "small result: every column drawn");
        assert.strictEqual(report["data-hint-before"], "absent", "small result: no hint about hidden columns");
    }

    // --- the negative control: a policy that really is too strict must fail this test, otherwise
    // a green run says nothing about the policy
    {
        const strict = fs.readFileSync(path.join(contextPath, "result.html"), "utf8");
        const file = path.join(harnessDir, "broken.html");
        // the same page, but scripts are only allowed from a nonce no tag carries
        fs.writeFileSync(file, strict.replace(/<head>/i, `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-neverused'">`));
        const { dom, log } = load(file);
        assert.ok(refusals(log).length > 0, "the harness detects a policy that blocks the page's scripts");
        assert.ok(visibleText(dom).length < 40, `a blocked page renders nothing (${visibleText(dom).length} chars)`);
    }
} finally {
    fs.rmSync(harnessDir, { recursive: true, force: true });
    fs.rmSync(profileDir, { recursive: true, force: true });
}

console.log("webviewCspRuntime: the real pages load under the real policy in headless Chrome, and a too-strict policy is detected");
