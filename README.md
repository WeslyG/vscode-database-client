<p align="center">
  <img src="resources/logo.png" width="120" alt="DB Client">
</p>

# DB Client for Visual Studio Code

A local-only database client for VS Code. Connections, queries and credentials stay on
your machine — there is no account, no cloud sync and no telemetry.

## Supported databases

| Group | Types |
|---|---|
| SQL | MySQL / MariaDB, PostgreSQL / Greenplum, SQLite, DuckDB, Microsoft SQL Server, Oracle, ClickHouse, TDengine |
| NoSQL and search | Redis / KeyDB / Dragonfly / Valkey, MongoDB, Cassandra / ScyllaDB, Elasticsearch / OpenSearch, Neo4j, ZooKeeper, etcd |
| Brokers and storage | Kafka, RabbitMQ, S3 / MinIO |
| Files and hosts | SSH, SFTP, FTP, SMB |

Which of them were actually run against a live server, and with which image, is in
[tested.md](tested.md).

## Usage

1. Open the DB Client panel in the activity bar and press `+`.
2. Pick the database type, fill in the connection and press `Connect`.
3. Expand the connection to browse schemas and tables, or open a query editor from the
   connection node.

All database types live in a single list — there is no separate SQL and NoSQL view.

### The connection list

- **Filter** — the box above the list filters as you type, by name, host, port, type (including
  KeyDB/Dragonfly/Valkey and OpenSearch) or tag. `Esc` clears it.
- **Sort** — the three icons next to the box order the list by name, by database type or by
  the last time a connection was used. The order is remembered.
- **Tags** are coloured chips next to the connection name. They are created in the connect
  form, next to the name, and a connection can carry several.
- **Clicking a database** opens a query editor bound to it; the triangle on the left expands
  the node instead. Clicking a table opens its data.
- Expansion state is remembered by the extension, so the panel looks the same after a
  restart.

## Query editor

- SQL completion and snippets (`sel`, `del`, `ins`, `upd`, `joi`, …)
- `Ctrl+Enter` runs the selection or the statement under the cursor
- `Ctrl+Shift+Enter` runs the whole file
- Result grid supports inline editing, filtering and export to Excel/JSON

## Credentials

Passwords, tokens and private keys are kept in the OS keychain through VS Code's
`SecretStorage`, one entry per connection. The connection list itself only holds the
non-secret fields, so a `settings.json` or `state.vscdb` copy of your profile does not
contain passwords.

## Logging

`dbclient-config.logLevel` controls what DB Client writes to the **Database Client**
output channel:

| Value | What you get |
|---|---|
| `off` (default) | nothing |
| `error` | connection and query failures |
| `info` | errors plus connect attempts and tree loads |
| `debug` | everything, including SQL text, timings and row counts |

Errors that need the user still appear as notifications at every level.
`DB Client: Show Log` opens the channel.

## Development

```bash
npm install
npm run dev        # webpack watch build
npm run typecheck  # tsc --noEmit (TypeScript 7)
npm run lint       # oxlint
npm test           # node test/run.js
npm run check      # lint + typecheck + tests
npm run build      # production build
```

Press `F5` to launch an Extension Development Host. Details, including how to run a
connector against a real server, are in [DEVELOP.md](DEVELOP.md).

## Notes

- Node.js does not allow duplicate attribute names, so a query returning two columns with
  the same name cannot be displayed in full.
- CodeLens is available for tables but not for stored procedures or functions.

## Credits

This project is a fork of the `vscode-database-client` extension by cweijan, with the
cloud/account features removed.
