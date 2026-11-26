<p align="center">
  <img src="resources/logo.png" width="120" alt="DB Client">
</p>

# Database Client for Visual Studio Code

A local-only database client for VS Code. Connections, queries and credentials stay on
your machine — there is no account, no cloud sync and no telemetry.

## Supported databases

- SQL: MySQL / MariaDB, PostgreSQL, SQLite, DuckDB, Microsoft SQL Server, Oracle,
  ClickHouse, Snowflake, Dameng, Kingbase, TDengine
- NoSQL and search: Redis, MongoDB, Elasticsearch, Neo4j, ZooKeeper
- Brokers and storage: Kafka, RabbitMQ, S3 / MinIO
- Remote access: SSH, SFTP, FTP

## Usage

1. Open the Database Explorer panel in the activity bar and press `+`.
2. Pick the database type, fill in the connection and press `Connect`.
3. Expand the connection to browse schemas and tables, or open a query editor from the
   connection node.

All database types live in a single tree — there is no separate SQL and NoSQL view.

## Query editor

- SQL completion and snippets (`sel`, `del`, `ins`, `upd`, `joi`, …)
- `Ctrl+Enter` runs the selection or the statement under the cursor
- `Ctrl+Shift+Enter` runs the whole file
- Result grid supports inline editing, filtering and export to Excel/JSON

## Development

```bash
npm install
npm run dev        # webpack watch build
npm run typecheck  # tsc --noEmit (TypeScript 7)
npm run lint       # oxlint
npm run build      # production build
```

Press `F5` to launch an Extension Development Host.

## Notes

- Node.js does not allow duplicate attribute names, so a query returning two columns with
  the same name cannot be displayed in full.
- CodeLens is available for tables but not for stored procedures or functions.

## Credits

This project is a fork of the `vscode-database-client` extension by cweijan, with the
cloud/account features removed.
