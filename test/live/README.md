# The live stand

Every database the extension supports, in docker, on fixed ports, plus a runner that drives
the extension's own connection classes and dialects against them.

```bash
docker compose -f test/live/docker-compose.yml up -d
npm run test:live
docker compose -f test/live/docker-compose.yml down -v
```

**Run it with Node 24, not 26.** The SQL Server suite loads `src/bin/tedious.js`, a prebuilt
bundle that Node 26 cannot load (`TypeError: Cannot read properties of undefined (reading
'prototype')` while its buffer shim initialises); Node 24 loads it and the suite passes. The
extension itself is unaffected - inside `out/extension.js` the bundle is compiled again by webpack.

A suite whose server does not answer is **skipped**, not failed, so starting one container
and running one suite is the normal way to work on a single driver:

```bash
docker compose -f test/live/docker-compose.yml up -d pg17
npm run test:live -- --only pg17
```

`npm run test:live -- --list` prints the suites; `--strict` turns skips into failures, which
is what a full run on a complete stand should do. `AIRDB_LIVE_JSON=/tmp/live.json` writes
the per-step results as JSON.

## The file servers

SMB, FTP and SFTP are not in the compose file: two of them are third-party images with their
own volumes, and all three want the same seeded folder to compare against.

```bash
test/live/file-servers.sh up     # start and seed: SMB 59445, FTP 59231, SSH 59222
test/live/file-servers.sh down
```

Each share gets the same tree - `docs/sql/dump.sql`, `logs/`, `scripts/deploy.sh`,
`images/dot.svg`, `readme.md`, `notes.txt`, an empty folder and a dotfile - so the three
trees can be opened side by side and should look identical apart from the server's own
quirks (vsftpd does not list dotfiles, Samba hides `.deleted`).

The script keeps the stands in the local engine (`docker -c desktop-linux`) because the
default CLI context here points at a remote test VM; it does not change the active context.

## What a suite is

`suites.js` holds one record per database version: the module and export the extension
loads, the connection settings, and the statements to run. SQL suites run the same sequence
— drop, create, insert, read back, update, delete, count — through the same `SqlDialect`
the tree uses, so a change to the SQL the extension generates shows up here.

Covered: MySQL 5.7 / 8.0 / 8.4 / 9, PostgreSQL 13 / 16 / 17, MongoDB 4.4 / 7 / 8,
ClickHouse 24.8 / 25.3, Cassandra 4.1 / 5.0, ScyllaDB 6.2, TDengine 3.3, Neo4j 4.4 / 5,
Oracle Free 23, SQL Server 2022, Redis 6.2 / 7.4, Valkey 8.1, SQLite, DuckDB, Greenplum 6.8,
etcd 3.5, SMB (Samba).

Redis, Valkey, SQLite and DuckDB need no container beyond the ones above; SQLite and DuckDB
write to `test/live/.tmp/`, which is created on demand and ignored by git.

## Memory

Oracle, SQL Server, the two Cassandra versions, ScyllaDB and Greenplum are heavy: bringing the
whole file up at once wants about 8 GB and Oracle is the first thing the kernel kills. Start the
heavy ones alone when you need them:

```bash
docker compose -f test/live/docker-compose.yml up -d oracle23
npm run test:live -- --only oracle23
docker compose -f test/live/docker-compose.yml stop oracle23
```

The light half — MySQL, PostgreSQL, MongoDB, Redis, Valkey, ClickHouse, Neo4j, TDengine,
SQLite, DuckDB — fits comfortably together and is what a routine full run needs.

## Adding a database version

1. add a service to `docker-compose.yml` with a free port on `127.0.0.1`;
2. add a record to `suites.js` pointing at that port;
3. run it.

Nothing else reads the port list: the compose file and the suites are the two halves of the
same fact, and a suite whose port nothing publishes simply skips.

## TLS

Run `node test/tlsOptions.test.js` for the offline option matrix. For real handshakes,
run `bash test/live/tls-certs.sh` to generate one-day certificates in `test/live/.tls`
(use `--force` to replace expired test files). Start one disposable TLS server at a time
on the listed loopback port, then run its probe from the repository root. The probes
require a running server. They leave container startup and teardown to the caller.

| Probe | Local port | Fixture |
|---|---|---|
| `node test/live/tls.js` | 59411 | PostgreSQL with SSL and plain connections, user, password and database all `airdb` |
| `node test/live/tls-mysql.js` | 59413 | MySQL with TLS, user `root`, password `airdb`, database `airdb_reg` |
| `node test/live/tls-redis.js` | 59412 | Redis TLS listener, no password, client certificate optional |
| `node test/live/tls-mongo.js` | 59421 | MongoDB with `preferTLS`, no authentication, client certificate optional |

Configure the server with `server.crt`, `server.key` and `ca.crt`. For MongoDB combine
the server certificate and key into one PEM file. Keep the CA private key outside
the container. The probes check that an untrusted peer fails verification by default,
a trusted CA works and an explicit opt-out still connects. The separate SQL Server
strict fixture opts out explicitly for its disposable self-signed server.

A server that asks for a client certificate needs its own trust store. ScyllaDB, for one,
ignores the CA in `certificate` for client verification and wants it named explicitly:

```yaml
client_encryption_options:
   enabled: true
   certificate: /certs/server.crt
   keyfile: /certs/server.key
   truststore: /certs/ca.crt          # without this a client certificate is "NOT trusted"
   require_client_auth: true
```

It also answers on the plain CQL port once encryption is on; a separate
`native_transport_port_ssl` only works when `native_transport_port` stays set too.

### Servers that boot slowly

A suite may declare `readySeconds`. When the connect fails with a "not there yet" error
(`ECONNREFUSED`, `Connection terminated unexpectedly`, Cassandra's `did not reply`), the runner
creates a fresh connection every 3 s for that long before it reports the suite as skipped. Without
it, Cassandra and ScyllaDB showed up as **failed** while they were merely still bootstrapping -
the driver's own connect timeout is shorter than a cold Cassandra start.

| Suite | What it needs |
|---|---|
| cassandra41, cassandra5, scylla | ~60-90 s to accept CQL; `readySeconds` covers it |
| greenplum | ~2-3 min to initialise the segments, and its `pg_hba.conf` allows only the container's own loopback. The host connects from the docker bridge address, so append `host all all 0.0.0.0/0 trust` to `/data/master/gpsne-1/pg_hba.conf` and reload with `/opt/greenplum-db-6.8.1/bin/pg_ctl reload -D /data/master/gpsne-1` (as `gpadmin`). Until the segments are up it answers "System was started in master-only utility mode". |
| oracle23 | ~2 GB of RAM on top of the docker VM; it is the one suite not run on the machine this file was written on, because the host was already swapping heavily. |

