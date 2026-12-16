# Development

Everything here runs locally: no account, no server, no network access beyond the
databases you point it at.

## Requirements

- Node.js 24
- VS Code 1.148 or newer (the `engines.vscode` floor)
- Docker, only if you want to run the connector smoke tests

## Getting started

```bash
npm ci
npm run dev
```

`npm run dev` starts a webpack watch build that writes `out/`. Press `F5` (or run the
"Extension" launch configuration) to open an Extension Development Host with the
extension loaded. Reload that window after a rebuild.

The extension id is `jry.dbclient`; the display name and all user-visible strings are
`DB Client`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | webpack watch build |
| `npm run build` | clean, typecheck and production build |
| `npm run typecheck` | `tsc --noEmit` — TypeScript 7, native compiler |
| `npm run lint` | oxlint over `src` |
| `npm test` | the whole test suite (`node test/run.js`) |
| `npm run check` | lint, extension and webview type checks, then tests |
| `npm run lib` | build the library entry |
| `npm run package` | `vsce package` into a `.vsix` |

Run `npm run check` before every commit. On Windows and Linux, CI runs `npm ci`,
`npm run build`, `npm run check` and strict SQLite and DuckDB suites. Both jobs also
check transaction outcomes, audit production and full dependencies at the high threshold, package
locally and load the archived external drivers. The standalone app uses its own
lock in `standalone/`.

## Layout

```
src/
  extension.ts              activation, command registration, command wrapper
  common/                   Console (logging), Global (config/state), constants, util
  model/                    tree nodes; one folder per database family
    interface/node.ts       the base Node: tree item, connection identity, persistence
  provider/                 the node tree (data) and the webview list that draws it
  service/
    connect/                one IConnection per database type
    dialect/                one SqlDialect per SQL database (SQL text, not results)
    connect/sqlite/         SQLite in-process through node:sqlite
    secretStore.ts          OS keychain access via vscode.SecretStorage
    tag/tagStore.ts         tag definitions, colours and per-connection assignment
    connectionManager.ts    connection pool, dialect and node wiring
  common/sqlStatements.js   splits a script into single statements (SQLite, Cassandra)
  vue/                      webviews (connect form, result grid, connection list) built by webpack
test/                       plain Node tests, no test framework
test/ui/                    happy-dom harness that mounts a real .vue file
```

### How a node works

`Node` (`src/model/interface/node.ts`) is both a `TreeItem` and the connection
descriptor. A child node is built with its parent, and `init(parent)` copies the
connection fields down, so `node.dialect`, `node.host` and friends are always available
without a lookup.

Connection identity is `key@@host@port`, with the database and schema appended where they
matter — see `getConnectId()`. `ConnectionManager` pools live connections by that string.

### Where a connection is written

`Node.serializeConnection(node)` is the only write path. It saves the secret fields to the
keychain, strips them from the object and stores the rest in `GlobalState`. Anything that
persists a connection must go through it, or credentials end up in plain text.

### The connection list is a webview

The left panel is not a `TreeView`. A tree cannot hold a search box, cannot style a tag and
keeps its expansion state in the workbench, so the panel is a webview view
(`src/provider/connectionListView.ts` + `src/vue/list/`).

The node tree stays the source of data: the provider sends rows lazily, children only when
a node is expanded, and the webview asks for the item menu of a row instead of VS Code
drawing it.

Two things are easy to get wrong here:

- **row identity**. A row id is the path from the connection (`<connectId>#Table/demo`), not
  the tree's `uid`: a group's filter row has no uid at all and columns of different tables
  share one. Duplicate ids make the panel highlight several rows and run commands on the
  wrong node;
- **the item menu** lives in `src/common/connectionMenu.json` (moved out of `package.json`,
  which only ever fed a TreeView). Which entries apply to a node is decided by
  `src/common/whenClause.js`, which evaluates the manifest-style `when` clauses. Titles
  still come from the `package.nls.*.json` bundles.

### Dialects return SQL

`SqlDialect` methods return a statement; they do not execute it. The caller runs the
string through `QueryUnit.queryPromise`. When a dialect needs a different query for a new
server version, the fix is in the dialect, and `test/*Dialect.test.js` pins the text.

## Tests

`npm test` runs every `test/*.test.js` through `test/run.js`. There is no framework: each
file is a script that throws on failure.

TypeScript sources are loaded with an esbuild require hook (`test/testSetup.js`), so tests
import `.ts` directly. The same file provides the `vscode` stub — add to it when a test
needs another API.

The webview components are tested for real: `test/ui/mount.js` compiles a `.vue` file with
`@vue/compiler-sfc` the same way webpack does and mounts it in `happy-dom`, with
`acquireVsCodeApi` stubbed to record messages. `test/connectionListUi.test.js` clicks,
types and presses keys; `test/connectionListFlow.test.js` wires the real provider to the
real component over a real SQLite file. The plan and the manual checklist are in
`docs/superpowers/plans/2026-11-27-connection-list-ui-testing.md`.

`tsconfig.json` runs with `strict: true`. There is no `any` in `src/`, and no
`@ts-ignore`/`@ts-expect-error`: a value whose shape is genuinely unknown (a driver row, a
webview message) is typed `unknown` and narrowed where it is used. The webview `.vue` files
are plain JS and are not type-checked; their contract with the extension is the message
protocol in `src/provider/`.

Rules of thumb:

- a bug found in the field gets a test that fails without the fix;
- a dialect change gets an assertion on the generated SQL;
- anything touching `SecretStore` must assert that no secret leaks into `GlobalState`;
- a webview interaction gets a test in `test/connectionListUi.test.js`, not a comment that
  it was checked by hand.

## Running a connector against a real server

The runner in `test/live/run.js` loads the extension's connector classes and dialects.
Suite definitions in `test/live/suites.js` contain connection settings, operations and
expected results. List the suites or run SQLite locally with Node 24:

```bash
npm run test:live -- --list
npm run test:live -- --only sqlite --strict
```

Server suites use disposable fixtures from `test/live/docker-compose.yml`. Start one
service at a time. For example, verify PostgreSQL 17 in an isolated Compose project:

```bash
docker compose -p dbclient-pg-check -f test/live/docker-compose.yml up -d --wait pg17
npm run test:live -- --only pg17 --strict
docker compose -p dbclient-pg-check -f test/live/docker-compose.yml down --volumes
```

`--strict` makes a skipped suite fail. Record the image and result in `tested.md`.

## Build notes

- TypeScript 7 ships a native compiler without a JavaScript API, so `ts-loader` cannot be
  used; webpack goes through `esbuild-loader` and `tsc --noEmit` runs separately.
- Heavy drivers (mongodb, mssql, oracle, officegen, node-xlsx, kafkajs, dmdb) are dynamic
  imports so they stay out of the main bundle.
- DuckDB loads `@duckdb/node-api` on demand. File sessions use the native instance
  cache with independent connection handles. Each in-memory database stays private.
  DuckDB TIME remains a string. The driver retains bigint values. The host converts
  them to decimal strings at the grid boundary, including nested and paged values.

## Local VSIX verification

**Distribution blocked.** Build only for isolated local testing. Do not publish,
upload artifacts or infer licensing from the extension publisher, package metadata
or an earlier license file. Unresolved rights, missing runtime dependencies and
critical data regressions each block release.

Use a fresh checkout and Node 24 on each target OS. Install optional dependencies
so npm selects the native DuckDB package for the current platform and CPU.
The same filename on different machines contains different native files.
Build separately for Windows x64 and Linux x64. Keep the two outputs separate.

```bash
npm ci
npm run build
npm run check
npm run test:live -- --only sqlite --strict
npm run test:live -- --only duckdb --strict
node test/live/commitOutcome.js --only sqlite
node test/live/commitOutcome.js --only duckdb
npm audit --omit=dev
npm audit
npm run package
node test/live/vsixSmoke.js dbclient-3.0.0.vsix
```

Set `VSCODE_EXECUTABLE_PATH` to the actual VS Code executable before the last
command. On Windows use Code.exe. On Linux use the Electron executable inside
the VS Code distribution and run the smoke command in a D-Bus session. The
script selects headless Chromium on Linux. It needs no browser download.

The package script invokes pinned local VSCE, reads webpack externals and their
installed runtime dependencies, and sets the VSIX target. It uses the existing
production output. Rebuild after code changes. VSCE can warn about the file count
because drivers stay external. The test extracts a trusted local VSIX outside the
checkout, verifies its target and runtime modules, and rejects test fixtures.
Both modes temporarily remove the entry point and DuckDB native binding in
separate checks. Missing entry resolution and driver loading must each fail
for the expected reason. After restoration all external drivers must load.
CI uses `--archive-only` for these checks. Full verification additionally checks
activation failure without the entry point and successful activation with
`dbclient.connection.add` both with and without the lazy DuckDB binding. A fresh
development host opens the sidebar and runs SQLite SELECT 1 against a seeded
table. The test inspects isolated extension host logs and removes its temporary
profiles.

### Dependency and source review

The former DuckDB installation used node-pre-gyp and tar. The 1.4-series Node
API ships prebuilt platform modules and removes that install chain. No tar
override is needed. Review production and development audit reports separately
and verify proposed dependency changes against the relevant live suites. Avoid
forced bulk upgrades.

The table records local Git history and SHA-256 prefixes of repository blobs.
These identifiers do not establish upstream versions or redistribution rights.

| Input | Last change | SHA-256 prefix |
|---|---|---|
| LICENSE (empty) | 6c2e81d4 | e3b0c44298fc1c14 |
| src/bin/mockjs.js | 0e77a126 | 04f939805aa5b3e3 |
| src/bin/node-xlsx.js | 1a015e07 | fcd7a81203a9beef |
| src/bin/tedious.js | 1a015e07 | 5e0606ad15f0d208 |
| src/model/ftp/lib/connection.js | fbba3304 | c3e6bb19ecdf7262 |
| src/model/ftp/lib/parser.js | 70cbd80d | bd15dc7106ab9a23 |
| src/model/ftp/lib/xregexp.js | 70cbd80d | 57d2099f5288a26a |

Commit `a93aed52` contained an MIT license attributed to Weijan Chen (2019–2021).
Commit `6c2e81d4` emptied the file on 2024-09-14. Authorization for later changes
is unresolved. The mock generator, spreadsheet exporter, SQL Server driver and
FTP client consume these vendored sources. The tedious bundle includes component
notices such as safe-buffer and Microsoft copyright text. The complete upstream
sources, revisions, license texts and notice obligations still need verification
for the bundles and modified FTP sources. Check those records alongside the npm
lock and shipped notices before considering distribution.

## Conventions

- No backwards compatibility shims: this is a 3.x line with no legacy data to carry, and
  migrations were removed on purpose.
- User-visible strings go through `vscode.l10n.t` (extension side) or the webview
  dictionaries in `src/vue/i18n/lang` (webview side). Every locale gets the new key.
- Logging goes through `Console.info` / `Console.debug`; never `console.log`.
- Deleting a command means removing the entry from `package.json`, its `package.nls*.json`
  labels, its handler and any menu that pointed at it.
