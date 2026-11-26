# Instructions for agents working in this repository

This file is for an AI agent picking up work in `AirDB-vscode`. Read it before changing
anything. `DEVELOP.md` explains how the code is put together; this file explains how to
behave here.

## Ground rules

1. **Local commits only.** Commit as work progresses, but never `git push`, never open a
   merge request, never tag. The owner pushes.
2. **No backwards compatibility.** This is the 3.x line, restarted from scratch: there is
   no old data to carry, and every migration was deliberately deleted. Do not add
   compatibility shims, deprecation paths or "just in case" fallbacks. If something is
   obsolete, delete it.
3. **Deletion needs two confirmations.** Show what and where, ask "точно удаляем?", and
   only after a second "yes" delete. Applies to files, commands, settings, git branches.
4. **Ask before assuming.** If a request has more than one sensible reading, ask. The
   owner answers briefly and directly and prefers a question to a wrong guess.
5. **No cloud, no account, no telemetry.** That surface was removed on purpose. Nothing
   may phone home.
6. **Work in this directory.** Do not scan the rest of the machine.

## Language

- Code, comments, commit messages, docs: **English**.
- Conversation with the owner: **Russian**.
- Chinese is gone from the project; do not reintroduce it. Every user-visible string has a
  key in each `package.nls*.json` (extension) or `src/vue/i18n/lang/*.js` (webviews).

## Before you start

```bash
npm install          # if node_modules is missing
npm run check        # lint + typecheck + tests, the baseline must be green
```

A green baseline is 0 lint errors, 0 type errors and every file in `test/` passing. There
are ~60 lint warnings that are known and accepted; do not add to them.

## While you work

- **TypeScript 7 has no JavaScript API.** webpack uses `esbuild-loader`; `tsc --noEmit` is
  a separate step. Never add `ts-loader`.
- **`strict` is off** and that is intentional (turning it on is ~730 findings, its own
  project). Do not flip it.
- **Heavy drivers are dynamic imports.** Adding a static import of mongodb, mssql, oracle,
  officegen, node-xlsx, kafkajs or dmdb to a hot path puts megabytes back in the main
  bundle.
- **`Node.serializeConnection` is the only write path for a connection.** Anything else
  leaks passwords into `GlobalState`. If you persist a connection, go through it.
- **Dialects return SQL, they do not run it.** Fix query text in the dialect and pin it in
  the matching `test/*Dialect.test.js`.
- **Log through `Console.info` / `Console.debug`.** `console.log` is not the channel and
  `Console.log` is the error level.
- **Remove a command completely**: handler in `src/extension.ts`, entry in
  `package.json` → `contributes.commands`, every menu that referenced it, and its label in
  all `package.nls*.json`.

## Verifying a change

Minimum for any commit:

```bash
npm run check
```

For anything that touches a connector, also run it against a real server:

```bash
docker run -d --name pg-smoke -p 55432:5432 \
  -e POSTGRES_PASSWORD=airdb -e POSTGRES_USER=airdb -e POSTGRES_DB=airdb postgres:16-alpine
./scripts/smoke.sh PostgreSQL '{"host":"127.0.0.1","port":55432,"user":"airdb","password":"airdb","database":"airdb","schema":"public"}'
docker rm -f pg-smoke && docker rmi postgres:16-alpine
```

**One container at a time**, removed together with its image when the check is done. The
images are gigabytes each. `tested.md` records what has already been run and with which
image; update it when you check something new or find something broken.

For UI changes, rebuild (`npm run dev`) and reload the Extension Development Host. Screen
capture does not work on this machine, so a visual check is the owner's job: say what to
look at instead of claiming you saw it.

## Traps that have already bitten

- `SqliteConnection` emitting `error` on an emitter nobody listens to kills the extension
  host (`ERR_UNHANDLED_ERROR`). Report through the callback instead.
- FTP and SSH nodes keep a plain connection descriptor in `parent`; it is not a `Node`.
  Walk up to the node that owns the connection before calling `ConnectionManager`.
- `connect()` implementations must settle on every path. A server that closes the socket
  during the handshake only produces `close`, and a promise that never settles leaves the
  tree spinning forever.
- TDengine, ClickHouse and others reserve words like `comment`, `rows`, `key`; alias them
  with backticks.
- A driver whose SQL fails must not take the process down: every `query()` needs a
  rejection path.

## Commits

One concern per commit, message in English, body explaining why the change was needed —
what was broken or what was missing — not a restatement of the diff. Reference the bug
symptom when fixing one ("expanding an FTP connection threw …"), because that is what
makes the commit findable later.

Example:

```
Stop a saved SSH connection from crashing the tree

A plain SSH connection keeps host, port and user at the top level and has no nested ssh
config, but the provider read connectInfo.ssh.key unconditionally, so saving one threw
"Cannot set properties of undefined" while rendering the list.
```

## Where things are

| Need | File |
|---|---|
| Add or remove a command | `src/extension.ts`, `package.json`, `package.nls*.json` |
| Change the connection list (order, filter, labels) | `src/provider/treeDataProvider.ts` |
| Change what a connection looks like in the tree | `src/provider/tagDecorationProvider.ts` |
| Add a setting | `package.json` → `contributes.configuration`, `ConfigKey` in `src/common/constants.ts` |
| Change how a database is dialled | `src/service/connect/<type>Connection.ts` |
| Change generated SQL | `src/service/dialect/<type>Dialect.ts` |
| Change the connect form | `src/vue/connect/index.vue` and `src/vue/connect/component/` |
| Credentials | `src/service/secretStore.ts` |
| Tags | `src/service/tag/tagStore.ts` |
| Tests | `test/*.test.js`, harness in `test/testSetup.js` |
