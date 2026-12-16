# DB Client Standalone

This directory contains the Tauri-based standalone host for DB Client and similar built-in VS Code extensions.

The first version loads extensions only from `standalone/extensions/` and implements a focused VS Code API compatibility layer. It is not a general-purpose VS Code replacement.

## Credentials and saved profiles

Standalone saves public connection settings such as the host and username. It keeps passwords, SSH passphrases, tokens and secret connection URLs in memory only for the current extension host session. After restarting the app or host, edit the saved profile and re-enter its credentials before connecting. The VS Code extension continues to use VS Code SecretStorage.

**Older standalone builds may have left plaintext credentials in `secrets.json`.** This version never reads, imports, updates or deletes that file. On Windows, check `%APPDATA%\net.lingyun.dbclient.standalone\jry.dbclient\global\secrets.json`. For a directly launched Node host, check `jry.dbclient/global/secrets.json` under `DBCLIENT_STANDALONE_STORAGE` (default `standalone/.data`). Keep any existing file private and rotate credentials that may have been exposed.

## Development

Use Node 24. Install both locked dependency sets from the repository root.

```bash
npm ci
cd standalone
npm ci
npm run check:workspace
```

After running `npm run prepare:extensions`, use `npm run check:prepared-extensions` to verify the prepared standalone extension set contains only DB Client.

For a full pre-package verification pass, run:

```bash
npm run verify
```

This runs workspace checks, typecheck, build, DB Client extension preparation, the default extension-set guard, unit tests, and the full standalone IPC smoke suite. It does not build MSI/NSIS installers.

The standalone build uses the root esbuild and webpack dependencies to generate the extension and webviews in `standalone/out`. It leaves the VSIX build in `out` untouched. Preparation stages the reviewed drivers in `standalone/extensions/dbclient/node_modules`, including the DuckDB binding for the build platform. Run preparation again after switching platforms.

## Running The Standalone Host

```bash
cd standalone
npm run build
npm run build:dbclient
npm run prepare:extensions
npm run tauri --workspace @dbclient-standalone/app -- dev
```

The development runner expects `node` to be available on `PATH`.

## Packaging

Packaged builds include the compiled extension host, VS Code shim, protocol package, prepared extensions, and a platform-specific Node runtime sidecar as Tauri resources. The packaging command does not download Node; provide a runtime explicitly:

```powershell
cd standalone
$env:DBCLIENT_STANDALONE_NODE_RUNTIME = (node -p "process.execPath")
npm run package
Remove-Item Env:\DBCLIENT_STANDALONE_NODE_RUNTIME
```

`DBCLIENT_STANDALONE_NODE_RUNTIME` may point to a Node executable, a directory containing `node.exe`, or a directory containing `<platform>/node.exe`. For Windows x64 packaging, the staged runtime path is `standalone/runtime/node/windows-x64/node.exe`. The application still falls back to system `node` during development.

## NSIS Installer Smoke Test

```powershell
cd standalone
npm run package
npm run smoke:nsis-install
```

This Windows-only smoke test installs the generated NSIS setup executable into a temporary directory, verifies that the installed extension set contains only DB Client, starts the installed `dbclient-standalone.exe`, runs `uninstall.exe /S`, and checks that no install directory, HKCU registry key, or `dbclient-standalone` process remains. It refuses to run if an existing HKCU DB Client Standalone install is detected. Set `DBCLIENT_STANDALONE_NSIS_INSTALLER` to test a specific setup executable.

## Tree IPC Smoke Test

```bash
cd standalone
npm run build
npm run build:dbclient
npm run prepare:extensions
npm run smoke:tree-ipc
```

The smoke test checks activation and the contributed `dbclient.connections` sidebar. It verifies that the HTML loads the prepared `list.js`, sends the webview's `ready` message and waits for a reply with root rows.

## Isolated Extension IPC Smoke Test

```bash
cd standalone
npm run build
npm run build:dbclient
npm run prepare:extensions
npm run smoke:isolated-extension-ipc
```

The smoke test copies the host, shim, protocol and prepared extension into a temporary directory outside the checkout with spaces and Cyrillic characters in its name. It checks that a missing native DuckDB binding fails to load, restores the file, loads all external drivers and runs the sidebar check with isolated storage. Add `-- --all` to run the other IPC scenarios there too. This is part of `npm run verify`.

## Dialog IPC Smoke Test

```bash
cd standalone
npm run build
npm run smoke:dialog-ipc
```

The smoke test starts the Node extension host with a temporary fixture extension, executes a command that awaits `showInputBox` and `showQuickPick`, sends simulated frontend responses, and verifies the command returns both dialog values.

## File Dialog IPC Smoke Test

```bash
cd standalone
npm run build
npm run smoke:file-dialog-ipc
```

The smoke test starts the Node extension host with a temporary fixture extension, executes a command that awaits `showOpenDialog`, sends a simulated frontend file URI response, and verifies the command returns the selected `Uri.fsPath`.

## Text Document IPC Smoke Test

```bash
cd standalone
npm run build
npm run smoke:text-document-ipc
```

The smoke test starts the Node extension host with a temporary fixture extension, opens an untitled SQL text document, sends a simulated frontend editor response, and verifies the command sees the active editor content.

## External Actions IPC Smoke Test

```bash
cd standalone
npm run build
npm run smoke:external-actions-ipc
```

The smoke test starts the Node extension host with a temporary fixture extension, exercises `vscode.open`, `env.openExternal`, and text clipboard APIs, sends simulated frontend responses, and verifies the command receives the expected values.

## Workbench Feedback IPC Smoke Test

```bash
cd standalone
npm run build
npm run smoke:workbench-feedback-ipc
```

The smoke test starts the Node extension host with a temporary fixture extension, exercises output channels, status bar items, and virtual terminals, then verifies the status bar command uses the generic command bridge.

## Workspace FS IPC Smoke Test

```bash
cd standalone
npm run build
npm run smoke:workspace-fs-ipc
```

The smoke test starts the Node extension host with a temporary fixture extension, exercises `vscode.workspace.fs` against `context.globalStorageUri`, and verifies read, write, stat, readDirectory, createDirectory, and recursive delete behavior.

## Workspace Metadata IPC Smoke Test

```bash
cd standalone
npm run build
npm run smoke:workspace-metadata-ipc
```

The smoke test starts the Node extension host with a temporary fixture extension, sets `DBCLIENT_STANDALONE_WORKSPACE`, and verifies `workspace.workspaceFolders`, `workspace.name`, `workspace.rootPath`, `context.asAbsolutePath`, storage path aliases, and `context.logUri`.

## Notification IPC Smoke Test

```bash
cd standalone
npm run build
npm run smoke:notification-ipc
```

The smoke test starts the Node extension host with a temporary fixture extension, executes a command that awaits `showInformationMessage`, sends a simulated frontend action response, and verifies the command returns the selected action.

## Webview IPC Smoke Test

```bash
cd standalone
npm install
npm run build
npm run build:dbclient
npm run prepare:extensions
npm run smoke:webview-ipc
```

The smoke test starts the Node extension host, waits for DB Client activation, executes `dbclient.connection.add`, verifies that a webview panel emits HTML containing standalone local resource URIs, sends a simulated webview `init` message, and verifies the extension replies with `syncState`. If `build:dbclient` cannot find `webpack`, install the root project dependencies as described in Development.

## Extension Diagnostics IPC Smoke Test

```bash
cd standalone
npm run build
npm run smoke:extension-diagnostics-ipc
```

The smoke test starts the Node extension host with a temporary fixture extension and verifies that `extension.diagnostics` reports the activated extension, contributed view, and command count.

## VS Code API Compatibility IPC Smoke Test

```bash
cd standalone
npm run build
npm run smoke:vscode-api-compat-ipc
```

The smoke test starts the Node extension host with the separate `extension-host/test/fixtures-compat` fixture and verifies configuration updates, file watchers, URI/RelativePattern helpers, sidebar webview views, progress IPC, completion/hover/document-symbol/range-formatting provider IPC, text editor lifecycle IPC, extension exports, context-key-filtered menus, secret storage, and command discovery. It does not change the default DB Client-only prepared extension set.

## Extension Diagnostics Troubleshooting

The standalone workbench includes an extension diagnostics panel. Use it when a bundled VS Code-style extension does not appear or does not activate. The panel shows discovery, manifest parsing, contribution registration, main file resolution, module import, activation status, recent diagnostic events, command count, and contributed views. A failed extension should show the phase and error message that caused the failure.

## Packages

- `protocol`: shared IPC message types and JSON-line utilities.
- `vscode-shim`: the compatible `vscode` module exposed to extensions.
- `extension-host`: Node.js sidecar that loads built-in extensions.
- `app`: Tauri workbench UI and native packaging.
