# Backlog

## Done (2026-11-26)

- ~~Connection target (global/workspace)~~ — removed: everything is local, one store.
- ~~Colored tags per connection~~ — done: `TagStore`, tags next to the connection name in
  the form, colour + badge in the tree.
- ~~Filter the connection list~~ — done: search button in the view title, matches name,
  host, port, type and tag names.
- ~~Sort the connection list~~ — done: by name, by type, by last use; remembered.
- ~~Hide names~~ — removed: the feature was not needed.
- ~~Migrations~~ — removed: the 3.x line starts clean, nothing to carry.
- ~~Opt-in logging~~ — done: `dbclient-config.logLevel`, off by default.
- ~~Docker round over the connectors~~ — done, see `tested.md`. Six bugs fixed.

## Open

- Microsoft SQL Server, Oracle, Snowflake, Redshift, KingbaseES, Dameng and Doris are
  untested: no reachable image or no account. Run `scripts/smoke.sh` for each on a machine
  that can (see `tested.md`).
- S3 upload and download through the tree are untested (only listing was checked).

Left over from that work, needs a decision (each is a deletion, so it waits for two
confirmations):

- `src/service/connect/config/connnetionConfig.ts` — the class described the old
  global/workspace export shape and is now unused.
- `dbclient.changeTableName`, `dbclient.ssh.terminal.hear` — palette entries declared
  years ago with no handler behind them.
- `dbclient.table.show` — registered duplicate of `dbclient.table.find`.

## Refactoring plan (2026-11-26)

Items 1-4 are done, see the commits from that day. What is left, in the order it was
agreed:

1. ~~Tests~~ — done: esbuild instead of ts-node, `npm test`, `npm run check`.
2. ~~`Console.log` stole focus~~ — done: it only appends now, `dbclient.log.show`
   reveals the channel.
3. ~~Dead modules~~ — done: `connection-pool.js`, `mongoImportService`,
   `historyProvider`, `classicTerminalService`, the ES spec type stub.
4. ~~15.6 MB bundle~~ — done: heavy drivers are dynamic imports, main bundle 5.9 MB.

Still open:

### 5. Strict mode: 733 findings

`strict: false` and `noImplicitAny: false` are pinned in tsconfig because the native
TypeScript 7 compiler defaults to strict and the codebase does not pass it. Breakdown
when strict was enabled: 169×TS2345, 93×TS2564 (properties without an initializer),
82×TS2532 (possibly undefined), 63×TS2322, 49×TS18048.

Cut it by directory, not by error code: `service/dialect` → `service/connect` →
`model` → `vue`. Each step ends with `strict: true` still off but fewer `any`.

### 6. God components

- `src/vue/connect/index.vue` — 1443 lines: three tabs, the database menu, the SSH
  section and validation in one `setup`.
- `src/vue/result/App.vue` — 859 lines.
- `src/vue/design/ColumnPanel.vue` — 437 lines.

Split the connect form by tab first; it is the file that changes most often.

### 7. `any`, logging and dead comments

- 303 `: any` / `as any` / `<any>`.
- 21 `console.log` in production webview code (`result/App.vue`, `redis/keyView.vue`,
  `design/ColumnPanel.vue` and others).
- 29 commented-out code blocks, 6 TODO/FIXME.

### 8. i18n

`src/vue/i18n/lang/en.js` holds 13 keys while 109 are used — it works only because the
keys are English sentences. ar/fr/ja/ko carry 68 keys each, ru 85, so a part of the UI
is untranslated in every locale. Either finish the dictionaries or declare English keys
the single source and drop the partial ones.

### 9. Connector and dialect duplication

20 classes in `src/service/connect/*Connection.ts` (3202 lines) and 11 dialects
(2348 lines) repeat the same method sets. Do not extract a common parent for symmetry:
first write down what actually differs per backend (usually 3-5 lines), then share only
that.

### 10. Repository leftovers

- `standalone/` — a separate Tauri application inside the repo, not part of this build.
- `docs/superpowers/plans/` — 8 plans from earlier iterations.
- `src/bin/` — 2.9 MB of vendored JS. `tedious.js` could be replaced with the npm
  package, `node-xlsx.js` with `exceljs`; both are already lazily loaded, so this is
  about size on disk rather than startup.

### Security note

Connection passwords are stored in plain text in the VS Code memento. The AES layer was
removed together with the account that supplied its key, so this is not a regression
against the fork's goal, but `vscode.SecretStorage` (OS keychain, still local-only)
would be the right replacement.

---

# Dialect or differenct database

1. `export interface SqlDialect`
2. `export interface IConnection`
3. `export abstract class AbstractDumpService`
4. `export interface ImportService`
5. `PageService`(mysql、postgresql)
6. `export interface StatusService` (mysql only now)
