# The live stand

Every database the extension supports, in docker, on fixed ports, plus a runner that drives
the extension's own connection classes and dialects against them.

```bash
docker compose -f test/live/docker-compose.yml up -d
npm run test:live
docker compose -f test/live/docker-compose.yml down -v
```

A suite whose server does not answer is **skipped**, not failed, so starting one container
and running one suite is the normal way to work on a single driver:

```bash
docker compose -f test/live/docker-compose.yml up -d pg17
npm run test:live -- --only pg17
```

`npm run test:live -- --list` prints the suites; `--strict` turns skips into failures, which
is what a full run on a complete stand should do. `AIRDB_LIVE_JSON=/tmp/live.json` writes
the per-step results as JSON.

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

TLS is verified separately, because it needs certificates rather than another server:
`test/tlsOptions.test.js` covers the option matrix, and the probes that check a real
handshake live in the same `test/live` directory as `tls.js` (PostgreSQL), `tls-mysql.js`,
`tls-redis.js` and `tls-mongo.js`. They generate a throwaway CA and server certificate with
`test/live/tls-certs.sh` and start a container per database, so they do not need the stand.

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
