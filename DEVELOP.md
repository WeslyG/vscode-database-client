# Development

Everything here runs locally: no account, no server, no network access beyond the
databases you point it at.

## Requirements

- Node.js 20 or newer
- VS Code 1.95 or newer (the `engines.vscode` floor)
- Docker, only if you want to run the connector smoke tests

## Getting started

```bash
npm install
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
| `npm run check` | lint, typecheck and tests, in that order |
| `npm run lib` | build the library entry |
| `npm run package` | `vsce package` into a `.vsix` |

Run `npm run check` before every commit; it is what CI would run.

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
scripts/smoke.js            connector smoke test against a live server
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

`scripts/smoke.sh` drives the extension's own service layer (tree node, connection manager,
query unit) against a live server — the same path the tree uses, minus VS Code:

```bash
./scripts/smoke.sh PostgreSQL \
  '{"host":"127.0.0.1","port":55432,"user":"airdb","password":"airdb","database":"airdb","schema":"public"}'
```

Steps: build the node from the provider, connect, ping, write, read, expand the tree one
and two levels, list databases and tables. `SMOKE_SQL2` (write) and `SMOKE_SQL` (read) add
statements to run.

The script is bundled with esbuild first because several connectors are loaded with a
dynamic `import()`, which a CommonJS require hook cannot intercept.

`tested.md` records which databases have been run this way, with the image used, and what
was not testable.

### Docker, one at a time

```bash
docker run -d --name pg-smoke -p 55432:5432 \
  -e POSTGRES_PASSWORD=airdb -e POSTGRES_USER=airdb -e POSTGRES_DB=airdb postgres:16-alpine
./scripts/smoke.sh PostgreSQL '{...}'
docker rm -f pg-smoke && docker rmi postgres:16-alpine
```

Keep one container alive at a time and remove it when done — the images are large.

## Build notes

- TypeScript 7 ships a native compiler without a JavaScript API, so `ts-loader` cannot be
  used; webpack goes through `esbuild-loader` and `tsc --noEmit` runs separately.
- `strict` and `noImplicitAny` are off in `tsconfig.json`. Turning them on surfaces ~730
  findings; that is a separate piece of work, not a quick fix.
- Heavy drivers (mongodb, mssql, oracle, officegen, node-xlsx, kafkajs, dmdb) are dynamic
  imports so they stay out of the main bundle.
- `overrides: { tar: ^7.5.23 }` in `package.json` is required: an older `tar` in the tree
  fails the audit.

## Packaging

```bash
npm run build
npm run package        # writes dbclient-<version>.vsix
```

`publish.sh` wraps `vsce publish` and switches Node to 20 first.

## Conventions

- No backwards compatibility shims: this is a 3.x line with no legacy data to carry, and
  migrations were removed on purpose.
- User-visible strings go through `vscode.l10n.t` (extension side) or the webview
  dictionaries in `src/vue/i18n/lang` (webview side). Every locale gets the new key.
- Logging goes through `Console.info` / `Console.debug`; never `console.log`.
- Deleting a command means removing the entry from `package.json`, its `package.nls*.json`
  labels, its handler and any menu that pointed at it.
