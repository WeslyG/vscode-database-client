# DB Client 3.0 Reliability Implementation Plan

> **For agentic workers**

> Use `superpowers:executing-plans` for sequential work or `superpowers:subagent-driven-development` for independently reviewed tasks. Track progress with the checkboxes below.

**Goal**

Keep SQL on the selected target, report only confirmed writes, preserve data during backup and profile edits, and make both distributions independently verifiable.

**Architecture**

Keep the existing VS Code commands, driver registry and Vue pages. Separate profile identity, execution target and physical session ownership. Treat server acknowledgement, successful file replacement and persistence acknowledgement as the respective completion events.

**Tech stack**

Node 24, TypeScript 7, webpack 5, Vue 3, esbuild, VS Code, node:sqlite, PostgreSQL 17 and the separate Tauri workspace.

**Spec**

[Audit from 2026-12-15](../../../../vscode-database-client-audit/Аудит.md) against `7ff00d88e1cfaa592c6ef67ef627aae44cd47392`. This document contains the acceptance criteria even when the sibling audit folder is absent. [C01–C14](../../../../vscode-database-client-audit/checks.cjs) and [PostgreSQL reproducer](../../../../vscode-database-client-audit/postgres.cjs) are local evidence. Port cases to the repository test harness so CI can run on a fresh checkout.

## Global constraints

- Keep the 3.x local-only model. No telemetry, account, cloud sync or legacy config format. Never silently delete an existing profile, secret or backup.
- Preserve `engines.vscode: ^1.148.0`, TypeScript `strict: true`, the existing webpack loader and lazy heavy drivers. The audited manifest and tsconfig take precedence over stale setup notes.
- Keep `Node.serializeConnection` as the profile serialization boundary. Dialects produce SQL, connectors execute it. Use the existing logging and localization APIs. Add UI keys to the corresponding locale bundles.
- Use disposable databases, one container at a time. Run the matching live suite for a changed connector, include `--strict`, record the engine and result in `tested.md`, then release only the fixtures created for that run. A skipped or unavailable server provides no evidence of a pass.
- Each task starts with a failing case and ends with its focused check, `npm run check` and a local commit of just its listed files and applicable translations or test records. For UI changes, rebuild and exercise the changed action in an Extension Development Host. No push, tag or publication.
- Repository paths and commands below are relative to the clone root. Existing tests are edited in place. New root tests use `test/testSetup.js` and run as isolated scripts. Assertion snippets describe the named fixture in each task. The last checkbox gives the proposed commit subject.

## Review focus

1. Cancelling database selection must leave the active tab and target unchanged (03).
2. A profile removed during connection establishment must stay closed when the driver answers late (07).
3. A network loss after COMMIT was sent must leave the outcome unknown and prevent automatic replay (05).
4. A full disk during a dump must leave the previous backup readable (06).
5. A metadata-only rename must preserve both database and SSH secrets even when the keychain is unavailable (08–09).

---

## Delivery order and ownership

| Wave | Tasks | Exit evidence |
|---|---|---|
| Reproducible baseline | 01–02 | Clean checkout builds and checks on Windows and Linux |
| Critical data paths | 03–06 | Correct database and schema, rejected commit surfaced, restored values match |
| Profiles and driver behavior | 07–13 | Safe lifecycle, config round trip, exact SQL, reviewed defaults |
| Extension release candidate | 14–16 | PostgreSQL results, UI and isolated VSIX validated |
| Separate standalone candidate | 17–18 | Isolated startup, storage and restart checks pass |

The file list and interface at the start of each task define its scope. Work in numeric order for a single implementer. Dependencies allow independent scheduling. Serialize edits to `connectionManager.ts`, `queryUnit.ts` and `node.ts`. The extension candidate does not depend on standalone.

The initial behavior is documented in the [Windows run](../../../../vscode-database-client-audit/tests-after-build.log) and the [PostgreSQL run](../../../../vscode-database-client-audit/postgres.log). Root lint currently blocks the chained check. The last full Windows run failed 4 of 145 files. The existing SQLite and PostgreSQL suites passed 11 and 25 steps while missing the most important regressions. Use the new behavioral cases alongside those suites.

Paths in braces denote individual files sharing a directory and suffix. A new file is declared at its first use. Reuse the current harness for all later references. Run each live script only against the named disposable fixture.

## Baseline and CI

<a id="task-01"></a>
### Task 01 · Restore the Windows baseline

Start here

**Files** · `src/service/connect/{clickHouse,kafka,neo4j,s3,zookeeper}Connection.ts`, `src/model/es/model/esColumnNode.ts`, `src/model/s3/s3BucketNode.ts`, `src/model/etcd/etcdKeyNode.ts`

**Tests** · `test/{databaseTypes,connectionListProvider,connectionListFlow,longOperations}.test.js`

**Interface** · Preserve connector constructor parameters and the existing Node test entry points.

- [x] Add the regression case. Reproduce CRLF registry input, a Windows resource path, an open SQLite handle and the private temporary file check.

  ```js
  assert.match(view.webview.html.replaceAll('\\','/'), /out\/webview\/js\/list\.js/)
  ```

- [x] Reproduce with `npm run lint` and `npm test`. Expected initial failure — 10 lint warnings and four failed Windows tests in the unmodified checkout.
- [x] Implement the change. Convert unused private parameter properties to plain constructor parameters. Preserve all argument positions and any fields consumed outside the constructor. Normalize fixture line endings and URI separators. Close actual SQLite sessions in finally. Check POSIX mode on Unix and Windows ACL access for the generated file on Windows. Do not silently skip the privacy check.
- [x] Repeat the focused check and require a pass. Require zero lint warnings and zero failing test files on Windows. Confirm the native Linux path in 02.
- [x] Run `npm run check` and commit locally as `Restore strict lint and portable storage tests`.

<a id="task-02"></a>
### Task 02 · Make CI reproduce the checkout

After 01

**Files** · `.gitignore`, `package-lock.json` (new tracked file), `.github/workflows/main.yml`, `DEVELOP.md`, `agent.md`

**Tests** · `test/bundleLoad.test.js`

**Interface** · Use npm ci and Node 24 on Windows and Linux for main pushes and pull requests. Keep the standalone lock independent.

- [x] Add the regression case. Exercise a clean checkout with the CI environment variable set. The bundle test must report a missing production output as a failure in CI.

  ```js
  if (process.env.CI) assert.ok(fs.existsSync(bundle))
  ```

- [x] Reproduce with `git ls-files --error-unmatch package-lock.json`. Expected initial failure — missing tracked root lock and no main workflow trigger.
- [x] Implement the change. Track a reviewed lock generated with the normal native install. Use separate failing workflow steps for npm ci, npm run build and npm run check. Run the strict SQLite suite. Document Node 24, VS Code 1.148, strict mode and the actual live runner.
- [x] Repeat the focused check and require a pass. Run `npm ci`, `npm run build`, `npm run check` and `npm run test:live -- --only sqlite --strict` in a clean checkout. Require both OS jobs when CI runs.
- [x] Run `npm run check` and commit locally as `Check main from a locked install on Windows and Linux`.

## Critical data paths

<a id="task-03"></a>
### Task 03 · Bind New Query to the selected node

After 01 · P0 01 · C10

**Files** · `src/model/database/connectionNode.ts`, `src/service/result/queryWorkspace.ts`

**Tests** · `test/queryWorkspacePage.test.js`, `test/querySelection.test.js` (new), `test/live/queryTargets.js` (new)

**Interface** · `ConnectionNode.newQuery(): Promise<void>` resolves the child before QueryWorkspacePage.open(connection: Node). Keep the selected child as the handler target.

- [x] Add the regression case. Pick template1 from postgres. Capture the actual execution, paging and export nodes. Cancel a second picker. Also cover a single child and SQLite without catalogs. The live script uses the pg17 entry in test/live/suites.js and an accessible second database. The original audit used template1.

  ```js
  assert.equal(executed.database,'template1'); assert.equal(afterCancel,previousActive)
  ```

- [x] Reproduce with `node test/querySelection.test.js`. Expected initial failure — the handler still receives the parent.
- [x] Implement the change. Pair pick labels with child objects instead of reconstructing ids. Cancel before changing state. Use the resolved node for status and panel identity. Port the live New Query event from postgres.cjs using only disposable fixture settings.
- [x] Repeat the focused check and require a pass. Run `node test/queryWorkspacePage.test.js` and `node test/live/queryTargets.js` against PostgreSQL 17. Require current_database() = template1 after selection and an unchanged tab count on cancel.
- [x] Run `npm run check` and commit locally as `Bind query panels to the selected database`.

<a id="task-04"></a>
### Task 04 · Isolate simultaneous schemas

After 03 · P0 02 · C09

**Files** · `src/service/sessionKey.ts` (new), `src/service/connectionManager.ts`, `src/model/interface/node.ts`, `src/service/queryUnit.ts`, `src/service/result/query.ts`, `src/service/tunnel/sshTunnelService.ts`, `src/service/connect/connectService.ts`, `src/model/nodeUtil.ts`

**Tests** · `test/schemaSessions.test.js` (new), `test/live/queryTargets.js`, `test/connectionActivity.test.js`

**Interface** · `sessionKey(node: Node, sessionId?: string): string` encodes a tuple of profile key, engine, endpoint (including file path), database, schema and optional operation id. Keep tree ids stable. Track owner profile and tunnel on each pool entry. Use tuple serialization. Exclude credentials and credential-bearing URLs.

- [x] Add the regression case. Race two first opens and repeat with warm connections. Include same-target coalescing, failed schema setup and cancellation of one query. Test the same pair in reverse order.

  ```js
  assert.deepEqual(await Promise.all([read(a),read(b)]),['public','pg_catalog']); assert.equal(wrongSchemaQueries,0)
  ```

- [x] Reproduce with `node test/schemaSessions.test.js`. Expected initial failure — second caller uses the first schema.
- [x] Implement the change. Key pending and open sessions by the same tuple. Publish only after successful setup. Record the selected schema. On failure close that attempt and reject. Keep row-level status aggregated and scope query cancellation to its session. Reference-count shared tunnels. Preserve explicit operation-id cleanup via an exact lookup.
- [x] Repeat the focused check and require a pass. Run `node test/live/queryTargets.js` and `npm run test:live -- --only pg17 --strict`. Repeat the schema pair 50 times. Use the C09 fake and `node test/live/queryTargets.js --only mysql84` on a separate MySQL 8.4 fixture with two databases and `SELECT DATABASE()` for the MySQL path.
- [x] Run `npm run check` and commit locally as `Isolate pooled sessions by database and schema`.

<a id="task-05"></a>
### Task 05 · Wait for the transaction outcome

After 04 · P0 03 · C07

**Files** · `src/service/connect/{connection,mysqlConnection,postgreSqlConnection,duckdbConnection,oracleConnection}.ts`, `src/service/queryUnit.ts`, `src/service/result/query.ts`, `src/vue/result/App.vue`, `src/service/connect/queryRunner.ts`

**Tests** · `test/saveTransaction.test.js`, `test/connectionTransactions.test.js`, `test/live/commitOutcome.js` (new)

**Interface** · Keep callback-based beginTransaction. Type commit() and rollback() as `void | Promise<void>` for synchronous and asynchronous adapters. `QueryUnit.runStatements(connection: IConnection, statements: Array<{sql:string, values?:unknown[]}>): Promise<true>` resolves only after acknowledgement.

- [x] Add the regression case. Replace the copied transaction algorithm in the test with the real QueryUnit. Hold COMMIT open, reject it, inject a disconnect and a rollback failure. Exercise the deferred foreign key from postgres.cjs.

  ```js
  assert.deepEqual(eventsBeforeAck,[]); assert.deepEqual(eventsAfterReject,['updateFail']); assert.equal(replays,0)
  ```

- [x] Reproduce with `node test/saveTransaction.test.js`. Expected initial failure — the old path emits success before confirmation.
- [x] Implement the change. Await all terminal driver callbacks or promises. Keep synchronous SQLite valid. Declare the DuckDB run callback in its local driver interface. Preserve the primary statement error if rollback fails. On unknown commit outcome discard the session, keep edits marked dirty and advise verification. Serialize grid saves on the same connection and exclude unrelated statements during the transaction. Do not claim atomicity for drivers without transactions. Keep the bound session exclusively through COMMIT or ROLLBACK. Leave SQL Server pool ownership to 11.
- [x] Repeat the focused check and require a pass. Run `node test/live/commitOutcome.js` on PostgreSQL 17. Good row persists, bad row is absent and save rejects. Check delayed driver callbacks in the MySQL, Oracle and DuckDB suites. Verify each changed driver separately on a live fixture. Use the pg17 test settings for the new live script.
- [x] Run `npm run check` and commit locally as `Report saves only after the driver confirms commit`.

<a id="task-06"></a>
### Task 06 · Preserve dump contents and the previous backup

After 02, 04 · P0 04 · C05–C06

**Files** · `src/service/connect/connection.ts`, `src/service/connect/sqliteConnection.ts`, `src/service/dump/mysql/{main,getDataDump}.ts`, `src/service/dump/mysqlDumpService.ts`, `src/service/dump/dumpFile.ts` (new), `src/service/dialect/sqliteDialect.ts`

**Tests** · `test/dumpRoundTrip.test.js` (new), `test/longOperations.test.js`

**Interface** · Keep convertToDump(row: Row): Row. Introduce `writeDumpFile(path: string, write: (temporary: string) => Promise<void>): Promise<void>` for both dump paths.

- [x] Add the regression case. Re-import a real SQLite dump into an empty database, including an empty table, quotes, binary data, zero, false, empty text and NULL. Inject a stream failure, cancellation and a failed final rename over a sentinel backup.

  ```js
  assert.deepEqual(restored,source); assert.equal(endCount,1); assert.deepEqual(afterFailure,originalBytes)
  ```

- [x] Reproduce with `node test/dumpRoundTrip.test.js`. Expected initial failure — zero and empty text turn into NULL, empty result never ends.
- [x] Implement the change. Test null explicitly and use dialect-correct literals, with SQLite-specific text and blob handling. Make SQLite emit one end event itself, including for zero rows. Stop the consumer from synthesizing a second event for this driver. Await stream completion and errors. Close the operation session in finally. Replace the destination only after a successful same-directory temporary write. Clean up only the owned temporary file.
- [x] Repeat the focused check and require a pass. Run `npm run test:live -- --only sqlite --strict`. Compare restored values and types, assert empty-table completion within the test deadline and unchanged existing backup on every failure. Exercise the external mysqldump path separately.
- [x] Run `npm run check` and commit locally as `Preserve values and publish only complete dumps`.

## Profile and execution guarantees

<a id="task-07"></a>
### Task 07 · Close all sessions owned by a profile

After 04, 05 · P1 08 · C08

**Files** · `src/service/connectionManager.ts`, `src/model/interface/node.ts`, `src/provider/treeDataProvider.ts`, `src/service/connect/connectService.ts`, `src/service/common/databaseCache.ts`, `src/service/import/importService.ts`, `src/service/result/queryWorkspace.ts`

**Tests** · `test/profileLifecycle.test.js` (new), `test/connectionActivity.test.js`

**Interface** · `ConnectionManager.closeProfile(profileKey: string): void` invalidates a generation. Keep exact-session removal for imports and dumps. Never pass a profile key to the single-session API.

- [x] Add the regression case. Delete a SQLite profile while active and race a delayed connection with disable. Keep a similarly named profile open. Exercise a metadata-only update.

  ```js
  assert.equal(CM.peek(id),undefined); assert.equal(lateSocket.closed,true); assert.ok(CM.peek(otherId))
  ```

- [x] Reproduce with `node test/profileLifecycle.test.js`. Expected initial failure — the deleted profile keeps its active session.
- [x] Implement the change. Index sessions and pending work by owner. Invalidate before closing, reject late completions, release tunnels and clear active selection, probes, cached children and stale panel targets. Invalidate on endpoint or credential edits. Metadata changes keep sessions. Allocate the form key before computing any cancellation id.
- [x] Repeat the focused check and require a pass. Run `node test/connectionActivity.test.js`. Verify no profile-owned handle survives deletion, the other profile still works and a late attempt cannot reopen a disabled profile.
- [x] Run `npm run check` and commit locally as `Close owned sessions and discard stale connect results`.

<a id="task-08"></a>
### Task 08 · Separate profile records and credentials

After 01 · P1 06–07 · C02–C04

**Files** · `src/model/interface/node.ts`, `src/model/nodeUtil.ts`, `src/service/secretStore.ts`, `src/model/main/tableGroup.ts`, `src/provider/treeDataProvider.ts`, `src/service/connect/connectService.ts`, `src/vue/connect/index.vue`

**Tests** · `test/{secretPersistence,secretStore,credentialLeaks}.test.js`

**Interface** · `Node.serializeConnection(node: Node, intent: 'preserve' | 'replace' | 'clear'): Promise<Record<string, unknown>>`. Add esToken to ConnectionSecret. Use preserve for metadata writes, replace for a complete credential edit, clear only on explicit removal.

- [x] Add the regression case. Save token auth, different SSH and DB passwords, SSH passphrase and S3 keys twice. Simulate locked storage. Rename with credentials unavailable and assert zero calls to write or delete secrets.

  ```js
  assert.equal(record.esToken,undefined); assert.equal(restored.ssh.password,'ssh-only'); await assert.rejects(rejectedWrite)
  ```

- [x] Reproduce with `node test/secretPersistence.test.js`. Expected initial failure — token stays in the record or the live SSH object loses its password.
- [x] Implement the change. Construct a public record from allowed connection fields per driver, including independently copied nested SSH metadata. Update extract, apply and strip together. Restrict top-level password mapping to standalone SSH profiles. Do not copy DB passwords to tunnel credentials. Reject unconfirmed secret writes. Update every serializer caller including config import to pass its intent explicitly.
- [x] Repeat the focused check and require a pass. Run `node test/secretStore.test.js` and `node test/credentialLeaks.test.js`. Check round trips for every descriptor, no secret sentinel in state, logs or export, and no mutation of the source object.
- [x] Run `npm run check` and commit locally as `Keep connection records free of credentials`.

<a id="task-09"></a>
### Task 09 · Make config editing safe and observable

After 07, 08 · P1 05, 10 · C01, C14 · proposed config editing policy

**Files** · `src/service/connect/connectService.ts`, `src/service/connect/profileConfig.ts` (new), `src/model/interface/node.ts`, `src/provider/treeDataProvider.ts`, `src/common/state.ts`, `src/vue/connect/index.vue`, `src/model/main/tableGroup.ts`

**Tests** · `test/profileConfig.test.js` (new), `test/connectForm.test.js`

**Interface** · `parseProfileConfig(text: string): Record<string, Record<string, unknown>>` accepts one flat map keyed by profile id. Node.indent and provider.addConnection must reject on failure. Return success to the form only after both stores acknowledge.

- [x] Add the regression case. Open and save two profiles, rename one, supply malformed JSON, an empty map, an unknown id and an omitted id. Reject globalState.update after a secret edit. Test parallel saves.

  ```js
  assert.deepEqual(Object.keys(saved).sort(),['a','b']); assert.deepEqual(replies,['error']); assert.equal(previousSecret,restoredSecret)
  ```

- [x] Reproduce with `node test/profileConfig.test.js`. Expected initial failure — two records become zero or the form reports success after a failed write.
- [x] Implement the change. Validate the complete public snapshot before mutation. Accept edits to existing ids only, using the existing UI for additions and deletions. Reject stale snapshots and secret fields. Serialize read-modify-write operations. Use preserve on metadata edits. Compensate a failed second store by restoring the prior secret, surface a recovery error if restoration fails. Keep the form open on any error.
- [x] Repeat the focused check and require a pass. Run `node test/connectForm.test.js`. Verify accidental empty input, stale edits and write failures leave existing profiles intact. Check a real edit and reopen in the Extension Development Host.
- [x] Run `npm run check` and commit locally as `Preserve profiles on round trip and surface persistence failures`.

<a id="task-10"></a>
### Task 10 · Keep SQL intact and execution ordered

After 04, 05 · P1 09 and P2 scripts · C13

**Files** · `src/service/queryUnit.ts`, `src/common/sqlStatements.js`, `src/service/common/delimiterHolder.ts`, `src/commands/query.ts`, `src/service/connectionManager.ts`

**Tests** · `test/queryExecution.test.js` (new), `test/sqlParser.test.js`, `test/queryCommands.test.js`

**Interface** · `QueryUnit.runQuery(sql: string, connectionNode: Node, queryOption?: QueryOption): Promise<void>` settles after the last attempted statement. Keep existing workspace result routing and explicit run-all behavior.

- [x] Add the regression case. Compare SQLite direct and editor results for the literal below. Cover quoted delimiter text, PostgreSQL dollar quotes, MySQL routines, a failing middle statement, cancellation and a driver with deferred callbacks.

  ```js
  assert.equal(result,'first\n-- part of the data\nlast'); assert.deepEqual(attempted,[1,2]); assert.equal(maxInFlight,1)
  ```

- [x] Reproduce with `node test/queryExecution.test.js`. Expected initial failure — a line in the literal disappears or the returned promise settles early.
- [x] Implement the change. Remove regex comment stripping before lexical analysis. Recognize delimiter directives only outside quoted content. Preserve procedural batches. Use an awaited ordered loop for independent statements and stop on error or cancellation. Return the promise through the command handlers. Preserve explicit transactions and their original session.
- [x] Repeat the focused check and require a pass. Run `node test/sqlParser.test.js`, `node test/queryCommands.test.js` and `npm run test:live -- --only sqlite --strict`. Require exact text, stable ordering and no third statement after failure.
- [x] Run `npm run check` and commit locally as `Respect SQL literals and finish scripts in order`.

<a id="task-11"></a>
### Task 11 · Keep SQL Server transactions on one pool entry

After 05 · P0 03 follow-up

**Files** · `src/service/connect/mssqlConnection.ts`, `src/service/connect/pool/connectionPool.ts`, `src/service/connect/connection.ts`, `src/service/queryUnit.ts`

**Tests** · `test/{mssqlConnection,connectionPool,connectionTransactions}.test.js`, `test/live/suites.js`

**Interface** · Introduce `IConnection.withTransaction<T>(work: (tx: IConnection) => Promise<T>): Promise<T>` using 05 for single-session drivers. Override it for MSSqlConnnection with a transaction-scoped adapter over one `IpoolConnection<TediousConnection>`.

- [x] Add the regression case. Use two pool entries. Record the entry for BEGIN, both statements and COMMIT. Inject a failed checkout, failed commit and rollback. Include an unrelated concurrent query.

  ```js
  assert.deepEqual(transactionEntryIds,[1,1,1,1]); assert.equal(releaseCount,1); assert.equal(unrelatedEntryId,2)
  ```

- [x] Reproduce with `node test/mssqlConnection.test.js`. Expected initial failure — the entry is released immediately after BEGIN.
- [x] Implement the change. Run QueryUnit.runStatements through withTransaction. Route transaction queries directly to the leased driver handle. Give the local Tedious commit and rollback callback declarations an optional error parameter. Release once after acknowledgement or invalidate the handle on uncertain state. Explicitly reject an atomic save on unsupported engines. Keep separately requested non-atomic operations clearly labelled.
- [x] Repeat the focused check and require a pass. Run `node test/saveTransaction.test.js` and `npm run test:live -- --only mssql2022 --strict`. Verify the same server session id throughout the transaction and no partial data after rollback.
- [x] Run `npm run check` and commit locally as `Pin SQL Server edits to a single pool entry`.

<a id="task-12"></a>
### Task 12 · Use an explicit TLS verification policy

After 08 · P1 12 · C12 · proposed product decision

**Files** · `src/service/connect/{tls,mysqlConnection,redisConnection,mongoConnection}.ts`, `src/vue/connect/defaults.js`, `src/vue/connect/component/SSL.vue`, `README.md`

**Tests** · `test/tlsOptions.test.js`, `test/connectForm.test.js`, `test/live/tls.js`

**Interface** · Keep tlsPolicy(node: TlsNodeOptions): TlsPolicy. Proposed default when TLS is enabled is verify = node.sslVerify !== false. Preserve explicit false and show a visible warning. TLS disabled remains disabled.

- [x] Add the regression case. If this policy is selected, replace the current opt-in expectation. Exercise omitted, true and false values, CA rejection and a valid CA.

  ```js
  assert.equal(buildTlsOptions({useSSL:true}).rejectUnauthorized,true); assert.equal(buildTlsOptions({}),undefined)
  ```

- [x] Reproduce with `node test/tlsOptions.test.js`. Expected initial failure — the new expectation fails because the current default is false.
- [x] Implement the change. Set consistent driver and form defaults. Remove forced legacy minimum overrides where the driver baseline suffices. Test MongoDB URI precedence and the Redis and MySQL options. Document how to supply a private CA. Reject silent fallback after a validation failure.
- [x] Repeat the focused check and require a pass. Run `node test/connectForm.test.js`. Follow `test/live/README.md` for the PostgreSQL, MySQL, Redis and MongoDB TLS fixtures separately. Untrusted certificates fail by default, a supplied trusted CA succeeds.
- [x] Run `npm run check` and commit locally as `Verify TLS peers by default for enabled TLS profiles`.

<a id="task-13"></a>
### Task 13 · Limit SQL in logs and render error messages as text

After 05 · C11 and P2 messages

**Files** · `src/service/connect/queryRunner.ts`, `src/service/queryUnit.ts`, `src/common/Console.ts`, `src/service/result/resultMessageText.ts`, `src/vue/queryWorkspace/App.vue`, `src/vue/result/App.vue`, `src/service/result/query.ts`

**Tests** · `test/{progressAndLogs,resultMessageText,queryWorkspacePage}.test.js`, `test/workspaceErrorText.test.js` (new)

**Interface** · Keep Console.span(label: string) and the existing ERROR protocol. Use a non-SQL operation label and return plain text in message.

- [x] Add the regression case. Run a successful and failed query containing a sentinel at off, error, info and debug. Include a driver error echoing the SQL. Mount both pages with an error containing literal markup.

  ```js
  assert.equal(nonDebugOutput.includes('dummy-value'),false); assert.equal(dialog.textContent.includes('<b>literal</b>'),true)
  ```

- [x] Reproduce with `node test/progressAndLogs.test.js`. Expected initial failure — the info span contains the SQL literal.
- [x] Implement the change. Keep query timing and a safe error code below debug. Avoid forwarding raw SQL-bearing errors or stacks to that channel. Keep intentional debug SQL separate from credentials. Use text interpolation and template spacing in the pages.
- [x] Repeat the focused check and require a pass. Run `node test/resultMessageText.test.js` and `node test/workspaceErrorText.test.js`. Require no markup elements created by error text and no non-debug SQL sentinel.
- [x] Run `npm run check` and commit locally as `Keep query text out of routine logs and render errors literally`.

## Extension release candidate

<a id="task-14"></a>
### Task 14 · Preserve PostgreSQL result sets

After 05 · P2 RETURNING

**Files** · `src/service/connect/postgreSqlConnection.ts`, `src/service/result/writeAnswer.ts`, `src/service/queryUnit.ts`

**Tests** · `test/postgresReturning.test.js` (new), `test/live/suites.js`, `test/pgErrorPath.test.js`

**Interface** · PostgreSqlConnection.adaptResult returns rows for result sets with fields and an affectedRows object for count-only writes. Preserve rowCount separately when the caller needs it.

- [x] Add the regression case. Execute INSERT RETURNING id, UPDATE RETURNING with zero matches, ordinary UPDATE and a mixed script. Include a returned column named affectedRows.

  ```js
  assert.deepEqual(inserted,[{id:3}]); assert.deepEqual(noMatch,[]); assert.equal(plainWrite.affectedRows,1)
  ```

- [x] Reproduce with `node test/postgresReturning.test.js`. Expected initial failure — INSERT returns only an affectedRows object.
- [x] Implement the change. Use driver field metadata before command classification. Preserve typed empty grids. Add real returning checks to pg17 and keep count-only tests.
- [x] Repeat the focused check and require a pass. Run `npm run test:live -- --only pg17 --strict` and `node test/pgErrorPath.test.js`. Inspect the returned grid and the normal DML notification.
- [x] Run `npm run check` and commit locally as `Preserve rows and fields from PostgreSQL RETURNING`.

<a id="task-15"></a>
### Task 15 · Restore the nested results menu

After 02 · P2 webview

**Files** · `src/vue/result/component/Contextmenu/constant.js`, `src/vue/result/component/Contextmenu/components/Submenu.vue`, `webpack.config.js`

**Tests** · `test/resultSubmenu.test.js` (new)

**Interface** · Export SUBMENU_OPEN_TREND_LEFT and SUBMENU_OPEN_TREND_RIGHT as distinct string values. Use numeric SUBMENU_X_OFFSET and SUBMENU_Y_OFFSET, initially 0 for adjoining menu edges.

- [x] Add the regression case. Mount a nested submenu with simulated element rectangles near both edges of an 800 px viewport. Check finite coordinates and successful child selection.

  ```js
  assert.ok(Number.isFinite(left) && left >= 0 && left + width <= 800); assert.equal(clickCount,1)
  ```

- [x] Reproduce with `node test/resultSubmenu.test.js`. Expected initial failure — missing imports produce invalid geometry.
- [x] Implement the change. Restore the four exports. Clamp positions to the viewport for menus that fit. Treat missing exports as build errors for the webview bundle.
- [x] Repeat the focused check and require a pass. Run `npm run build`. Require zero missing exports and verify both opening directions in the results grid. Track remaining optional-driver and size warnings separately.
- [x] Run `npm run check` and commit locally as `Restore submenu positioning and validate exported bindings`.

<a id="task-16"></a>
### Task 16 · Verify the extension package and dependency tree

After 01–15 · extension release decision

**Files** · `package.json`, `package-lock.json`, `.vscodeignore`, `.github/workflows/main.yml`, `DEVELOP.md`, `tested.md`

**Tests** · `test/live/vsixSmoke.js` (new)

**Interface** · Pin the packaging tool as a development dependency. npm run package must use the local binary and create a VSIX without publishing. The isolated smoke script accepts a VSIX path as argv[2].

- [x] Add the regression case. Use the local packaging tool or the existing package script to build a VSIX in a disposable checkout, unpack outside the dependency tree and launch an isolated Extension Development Host with a temporary profile. Include a negative fixture lacking a required runtime dependency.

  ```js
  assert.ok(commands.includes('dbclient.connection.add')); assert.equal(sqliteResult,1)
  ```

- [x] Reproduce with `node test/live/vsixSmoke.js dbclient-3.0.0.vsix`. Expected initial failure — the deliberately incomplete package fails activation. The unmodified package must pass the same smoke test.
- [x] Implement the change. Review npm audit and npm audit --omit=dev independently, especially DuckDB's tar chain. Test native packages on each target OS. Verify shipped dependencies and vendored bundle provenance. Record upstream licensing evidence before distribution. Do not use forced blanket upgrades.
- [x] Repeat the focused check and require a pass. Run `npm ci`, `npm run build`, `npm run check`, `npm run package` and the smoke command with the generated filename. Open the sidebar, run SQLite SELECT 1 and inspect the isolated logs. Block release on critical data regressions, missing runtime dependencies or unresolved distribution rights.
- [x] Run `npm run check` and commit locally as `Verify the distributable extension outside the checkout`.

## Standalone release candidate

<a id="task-17"></a>
### Task 17 · Build and start standalone in isolation

After 02 · independent host work

**Files** · `build.js`, `standalone/scripts/{build-dbclient,prepare-extensions,build-standalone,smoke-tree-ipc,smoke-isolated-extension-ipc}.mjs`, `standalone/extension-host/src/extensionLoader.ts`, `standalone/package.json`, `standalone/package-lock.json`

**Tests** · `standalone/extension-host/test/{extensionContext,extensionLoader}.test.ts`, `standalone/scripts/check-prepared-extensions.test.mjs`

**Interface** · Keep the standalone esbuild entry. Have it produce a reviewed runtime dependency manifest from external imports. Stage production dependencies with the prepared extension. Preserve workspace isolation.

- [x] Add the regression case. Exercise an install under a temporary path with spaces and Cyrillic characters. Capture sidebar view creation and HTML for the contributed dbclient.connections webview. Test an incomplete runtime copy.

  ```js
  assert.equal(viewId,'dbclient.connections'); assert.ok(html.includes('list.js'))
  ```

- [x] Reproduce with `npm --prefix standalone run verify`. Expected initial failure — esbuild rejects watch in build(), before IPC checks.
- [x] Implement the change. Remove the obsolete build option. Check the actual esbuild externals. Test the alternate webpack path only if retained. Its missing cassandra-driver was observed in a separate experiment. Replace fixed C:/fixture roots with temporary roots and reproduce loader failures in plain Node and Vitest before modifying loader code. Check the current webview identity instead of relying only on the former tree id. Review Vitest and Vite updates with their lock.
- [x] Repeat the focused check and require a pass. Run `npm --prefix standalone ci`, `npm --prefix standalone run verify` and `npm --prefix standalone run smoke:isolated-extension-ipc`. Require all workspace tests and IPC scenarios to pass outside the checkout without root module resolution.
- [x] Run `npm run check` and commit locally as `Build and activate the standalone extension in isolation`.

<a id="task-18"></a>
### Task 18 · Keep standalone credentials out of files

After 08, 17 · P1 11 · proposed product decision

**Files** · `standalone/extension-host/src/extensionContext.ts`, `standalone/vscode-shim/src/secrets.ts`, `standalone/README.md`, `standalone/app/src/App.tsx`

**Tests** · `standalone/extension-host/test/extensionContext.test.ts`, `standalone/vscode-shim/test/secrets.test.ts`, `standalone/scripts/smoke-vscode-api-compat-ipc.mjs`

**Interface** · If the session-only policy is selected, use the existing MemorySecretStorage for the first safe standalone candidate. Show that credentials are session-only. Keep native VS Code SecretStorage unchanged. Persistent OS-backed storage is a separate option if restart persistence is required.

- [x] Add the regression case. Store, load and forget a sentinel within one session. Recreate the host over the same storage root. Verify public profiles persist and no secret-bearing file is created.

  ```js
  expect(await restarted.secrets.get('token')).toBeUndefined(); expect(filesContainSentinel).toBe(false)
  ```

- [x] Reproduce with `npm --prefix standalone test`. Expected initial failure — the host persists and reloads the secret in secrets.json.
- [x] Implement the change. Wire session storage and update the file-persistence tests to verify the new policy. Document re-entry after restart. Warn about pre-existing plaintext files without silently reading, converting or erasing them. Update the startup UI and preserve change events.
- [x] Repeat the focused check and require a pass. Run `npm --prefix standalone run verify`. On a Windows packaging host stage the Node 24 runtime as documented, run `npm --prefix standalone run package`, then validate a clean disposable install and restart. Treat native packaging as a separate result from JS verification.
- [x] Run `npm run check` and commit locally as `Keep standalone credentials in memory for the session`.

## Release checklist

- [x] Before packaging, interrupt a dump before its output opens. Preserve the previous backup and verify no delayed writer can recreate a temporary file after failure.

- [x] Before packaging, reproduce and close the SQL Server first-script disconnect found in the Task 11 follow-up. Start a manual transaction, interrupt its first batch on an active socket and queue a write from the same editor. Verify zero persisted rows with an independent connection and no replay. Keep the original failing fixture.

- [x] Attach the commit, tool versions, OS, fixture versions and actual test counts. Record skips separately. A missing engine is an unverified path.
- [x] Require the new profile, transaction, routing, script and restore checks in addition to the existing suite. Compare outcomes with the audit fixtures, allowing deliberate policy choices such as TLS to be recorded separately.
- [x] Verify an isolated VSIX on a clean profile. Confirm sidebar loading, selection, write failure, cancellation, restore and cleanup. Verify standalone separately if it is to ship.
- [x] On any wrong target, false success, secret in public storage or altered restore, stop distribution. Retain the failing fixture and original files. Revert only the implicated change in a new local commit after checking any data-format impact. Re-run its focused and integration tests before reassessing.

## Verification record

The source baseline was `7ff00d88`. Each checklist entry records an observed local result. It does not authorize publication. The audit and its original reproduction scripts live in the sibling audit directory of the local clone.

- Windows x64 build 26300 and Ubuntu 26.04.1 x64 under WSL used Node 24.22.1 and npm 11.19.1. VS Code was 1.151.0. The locked build, lint, both type checks and all 156 root test files passed. The GitHub-hosted workflow has not run on this local branch.
- The original audit harness passed 12/14 with two outdated test doubles. C03 now simulates the separate secret read and a failed write. C04 specifies the new explicit replacement intent. All 14 checks passed with those changes. The PostgreSQL harness now selects the database by its picker label. The original scripts and their results are preserved.
- See [tested.md](../../../tested.md#reliability-task-01-strict-live-checks) for commands, versions and individual outcomes across commits. Latest strict counts were PostgreSQL 17.12 (29), SQL Server 2022 16.0.4335.5 (27), MySQL 8.4.13 (11), SQLite 3.53.4 (11), DuckDB 1.4.5 (11), Oracle Free 23.26.4.0.0 (12), ClickHouse 25.3.14.14 (10), Neo4j 5.26.35 (10), Cassandra 5.0.9 (13), TDengine 3.3.6.0 (9), Redis 7.4.12 (16) and MongoDB 7.0.50 (11). No skipped scenario counts as passing. Kafka, S3 and ZooKeeper did not have live coverage.
- The release checks included two sessions with the same profile, an interrupted SQL Server first batch with a queued write, deferred commit errors, stale profile edits, cancellation, writing a dump over an existing backup, failed exports and actual restores. A failure held the candidate until a regression test and a repeat on disposable data confirmed the fix.
- The local VSIX builds at `dbf6d9db` contained 4,633 files each. On both systems the isolated extension host detected an incomplete archive, and a full install loaded the sidebar and queried SQLite and DuckDB. Windows also covered editing after rejection, backup recovery, database selection, cancelled selection and stopping a query without stopping its sibling. See [DEVELOP.md](../../../DEVELOP.md) for distribution restrictions. The current LICENSE is empty. No packages were published or signed.
- The final source at `374e7acb` used the same tree `d330e185` on both systems. Standalone passed 263 tests per OS (18 script, 11 protocol, 92 shim, 53 host, 89 app), 12 isolated IPC scenarios, negative missing-binding checks and another independent smoke. A secret written in one host process could not be retrieved after restart. The public profile persisted. A pre-existing secrets.json stayed byte-for-byte unchanged.
- On Windows, Rust 1.100.1 passed 22 tests. Both installer formats built with Node 24.22.1. The first installed application failed to open Query because webpack used a parent directory segment. The standalone build now emits sibling script paths. The final NSIS installation and restart passed with bundled Node, session warnings, an actual sidebar icon, SQLite results and English/Russian locale switching. The test uninstalled its temporary copy. The MSI was built only. Isolated Tauri frames logged a plugins exception and invalid URL errors during the passing checks.
- Local packages are platform-specific. This run did not validate native standalone on Linux or macOS, non-x64 platforms, optional integrations or the remote CI runner. The root lock audit reported 17 moderate findings including 7 in production. The standalone lock audit reported none.
- Both final VSIX files contained 4,633 files. The application, query editor and result page bundles matched after normalizing line endings. The final Windows install handled a rejected foreign key and a separate deliberate SQLite read lock, kept the pending change, and persisted the corrected value on explicit retry. The independent reader waited for UI acknowledgement before confirming the save. Successful restore, preservation of a previous backup on error, two menu choices, cross-panel PostgreSQL RETURNING, cancellation and target selection passed. PostgreSQL 17.12 passed 29 strict checks with zero skips. Its fixture and the test profiles were removed. The Linux install passed the SQLite row check, exact DuckDB bigint, count-only display and an independent read after shutdown. Both installed VSIX files switched English to Russian and back.
- Explicit TLS opt-outs remain supported. Previously saved insecure profiles require user attention. Standalone users must re-enter credentials on restart. Native VS Code keeps its SecretStorage provider. Earlier plaintext files are left untouched. Check [the standalone guide](../../../standalone/README.md#credentials-and-saved-profiles) for details.

## Post-review release verification

The initial review found nine problems after the task-level checks. Five
commits ending at `74945021` corrected target collisions, result ownership,
transaction isolation, repeated writes, restore fidelity, export replacement,
PostgreSQL abort reporting, dump selection and MySQL TLS handling.
The scoped review confirmed those nine corrections. Additional checks exposed
four residual issues. All packages up to and including that revision were
withdrawn from local use.

Five new failing cases were reproduced before making the last corrections.
The two focused files then passed all 36 tests. A duplicate SQLite table
name in TEMP now produces a read-only result when SQLite reports a non-main
column origin. Sorting and filtering cannot strand a pending save. A new
query invalidates the previous export. The MySQL restore fixture now checks
a procedure and a function separately. See the [database record](../../../tested.md#post-review-database-checks-on-december-17-2026).
These final changes were directly tested without a second external review.

Release source `ba4cfb6ca515bda5141e351fed1162fdb8c63b9a`
has tree `13a95105d8fa6b6d71b50764d48e8e9e76d59565`. Both platform builds
started from that tree. The additional documentation commit only records
the outcomes. Windows x64 and Ubuntu x64 in WSL used Node 24.22.1, npm
11.19.1 and isolated VS Code 1.151.0 profiles. The initial check from
the restricted shell failed one loopback assertion in connectionActivity.
The separate test and a full check with loopback access both passed without
changing the assertion.

### Results on the release source

- Both clean builds passed lint, the two type checks, all 159 root test
  files, 11 strict steps each for SQLite and DuckDB, rollback, retry and
  isolated grid saves. Both VSIX files contained 4,633 entries. Three
  webview bundles matched across platforms after normalizing line endings.
- Missing-entry and missing-binding checks, activation, nine driver loads
  and the SQLite sidebar query passed on both platforms. The installed
  extensions passed locale switching and real SQLite and DuckDB reads.
  The Windows installation additionally passed dirty-grid save/retry,
  duplicate table names across TEMP and main, stale export, snapshot row
  count, backup/restore, menu, cancellation, PostgreSQL RETURNING and
  collision checks. PostgreSQL 17.12 passed 29 strict steps. The old SQL
  file stayed unchanged and retained its target after a host restart.
- Both standalone runs passed 263 tests, 12 isolated IPC scenarios and
  another independent extension-host smoke. Windows passed 22 Rust tests.
  The installed NSIS application used its own Node, showed its session
  warning and SQLite icon, ran the query and switched languages on both
  launches. WebView2 held a temporary file after the first uninstall.
  After verifying and removing the test-only directories, the same package
  passed a second installation, restart and uninstall with a longer cleanup
  wait. Frame-level plugins and invalid URL diagnostics remain. The MSI
  file table contained 917 unique paths, including 913 resources verified
  against their staged paths and sizes. MSI installation remains untested.
- These builds are for local verification only. No publication, remote CI
  run, merge, push or tag was performed. The licensing and platform limits
  above still apply.
