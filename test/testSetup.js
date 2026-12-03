const path = require("path");
const fs = require("fs");
const Module = require("module");

const root = path.resolve(__dirname, "..");
const originalResolveFilename = Module._resolveFilename;

const vscodeStub = {
  l10n: {
    t(message, ...args) {
      return String(message).replace(/\{(\d+)\}/g, (_, index) => String(args[Number(index)] ?? ""));
    },
  },
  workspace: {
    getConfiguration() {
      return {
        get(_key, defaultValue) {
          return defaultValue === undefined ? 100 : defaultValue;
        },
        update() {
          return Promise.resolve();
        },
      };
    },
  },
  extensions: {
    getExtension() {
      return { extensionPath: root };
    },
  },
  window: {
    createStatusBarItem() {
      return { show() {}, hide() {}, dispose() {} };
    },
    createOutputChannel() {
      return { appendLine() {}, append() {}, show() {}, dispose() {} };
    },
    showErrorMessage() {},
    showInformationMessage() {},
    registerWebviewViewProvider() {
      return { dispose() {} };
    },
    registerTreeDataProvider() {
      return { dispose() {} };
    },
    // the file trees report uploads and downloads through this
    withProgress(_options, task) {
      return Promise.resolve(task({ report() {} }));
    },
    showOpenDialog() {
      return Promise.resolve(undefined);
    },
    showSaveDialog() {
      return Promise.resolve(undefined);
    },
    showQuickPick() {
      return Promise.resolve(undefined);
    },
    showInputBox() {
      return Promise.resolve(undefined);
    },
    showWarningMessage() {
      return Promise.resolve(undefined);
    },
  },
  env: { remoteName: undefined },
  EventEmitter: class EventEmitter {
    constructor() {
      this.listeners = [];
      this.event = (listener) => {
        this.listeners.push(listener);
        return { dispose: () => {} };
      };
    }
    fire(value) {
      for (const listener of this.listeners) listener(value);
    }
    dispose() {
      this.listeners = [];
    }
  },
  commands: {
    executeCommand() {
      return Promise.resolve();
    },
    registerCommand() {
      return { dispose() {} };
    },
  },
  Uri: {
    parse(value) {
      const scheme = String(value).split(":")[0];
      const rest = String(value).slice(scheme.length + 1);
      return { scheme, path: rest, toString: () => value };
    },
    file(value) {
      return { scheme: "file", path: value, fsPath: value, toString: () => `file://${value}` };
    },
    joinPath(base, ...parts) {
      const path = require("path");
      const joined = path.join(base.fsPath || base.path, ...parts);
      return { scheme: base.scheme || "file", path: joined, fsPath: joined, toString: () => `file://${joined}` };
    },
  },
  l10n: {
    t: (message) => message,
    bundle: undefined,
  },
  StatusBarAlignment: { Left: 1 },
  ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
  TreeItem: class TreeItem {
    constructor(label) {
      this.label = label;
    }
  },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  ThemeIcon: class ThemeIcon {
    constructor(id, color) {
      this.id = id;
      this.color = color;
    }
  },
  ThemeColor: class ThemeColor {
    constructor(id) {
      this.id = id;
    }
  },
  CompletionItem: class CompletionItem {
    constructor(label) {
      this.label = label;
    }
  },
  CompletionItemKind: { Text: 0, Method: 1, Function: 2, Field: 3, Value: 4 },
  Position: class Position {
    constructor(line, character) {
      this.line = line;
      this.character = character;
    }
  },
  Range: class Range {
    // vscode.Range accepts both (Position, Position) and (line, character, line, character);
    // code in this repo uses both, so the stub has to as well or a test passes on a lie
    constructor(start, end, endLine, endCharacter) {
      if (typeof start === "number") {
        this.start = new this.constructor.Position(start, end);
        this.end = new this.constructor.Position(endLine, endCharacter);
      } else {
        this.start = start;
        this.end = end;
      }
    }
    // vscode.Range.contains takes a Position or another Range; both are used in this repo
    contains(positionOrRange) {
      const start = positionOrRange.start || positionOrRange;
      const end = positionOrRange.end || positionOrRange;
      const afterStart = start.line > this.start.line
        || (start.line === this.start.line && start.character >= this.start.character);
      const beforeEnd = end.line < this.end.line
        || (end.line === this.end.line && end.character <= this.end.character);
      return afterStart && beforeEnd;
    }
  },
};

// the two-argument and four-argument Range constructors both need Position
vscodeStub.Range.Position = vscodeStub.Position;

Module._resolveFilename = function resolveFilename(request, parent, isMain, options) {
  if (request === "vscode") {
    return request;
  }
  if (request.startsWith("@/")) {
    return originalResolveFilename.call(
      this,
      path.join(root, "src", request.slice(2)),
      parent,
      isMain,
      options
    );
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

require.cache.vscode = {
  id: "vscode",
  filename: "vscode",
  loaded: true,
  exports: vscodeStub,
};

// TypeScript is transpiled with esbuild instead of ts-node: ts-node drives the
// TypeScript compiler API, which the native TypeScript 7 build does not expose.
const esbuild = require("esbuild");

// A few files under src/ are plain .js written as ES modules. Node would detect
// the import syntax and hand them to its ESM loader, which refuses the extensionless
// specifiers the project uses, so compile them to CommonJS the same way.
const originalJsHandler = require.extensions[".js"];
require.extensions[".js"] = function transpileJsIfEsm(module, filename) {
  if (!filename.includes(path.sep + "src" + path.sep)) {
    return originalJsHandler(module, filename);
  }
  const source = require("fs").readFileSync(filename, "utf8");
  if (!/^\s*(import|export)\s/m.test(source)) {
    return originalJsHandler(module, filename);
  }
  const { code } = esbuild.transformSync(source, {
    loader: "js",
    target: "node18",
    format: "cjs",
    sourcefile: filename,
  });
  module._compile(code, filename);
};

require.extensions[".ts"] = function transpileWithEsbuild(module, filename) {
  const source = require("fs").readFileSync(filename, "utf8");
  // import() is downlevelled to require() here. Left alone it goes through node's ESM
  // resolver, which refuses the extensionless "./connect/kafkaConnection" that the lazily
  // loaded connectors use, so a test that expands a Kafka, Mongo or SQL Server connection
  // died with "Cannot find module" while the bundled extension was fine.
  const { code } = esbuild.transformSync(source, {
    loader: "ts",
    target: "node14",
    format: "cjs",
    sourcefile: filename,
    // import() has to become require() here: node resolves the dynamic form as ESM, which
    // refuses an extensionless "./connect/kafkaConnection"
    supported: { "dynamic-import": false },
  });
  module._compile(code, filename);
};

function requireTs(relativePath) {
  return require(path.resolve(root, relativePath));
}

module.exports = { requireTs, vscodeStub, root };
