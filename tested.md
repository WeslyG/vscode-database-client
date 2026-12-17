# Проверка баз данных

Каждая база поднимается в Docker по одной, проверяется через тот же сервисный слой,
что использует дерево, контейнер после проверки удаляется вместе с образом.

```bash
<локальный раннер, вне репозитория> <dbType> '<json-параметры подключения>'
```

Шаги: сборка узла деревом → подключение → ping → запись (DDL/INSERT) → чтение →
раскрытие узла в дереве на один и два уровня → список баз → список таблиц.
Для SSH (это файловый браузер, а не БД) подключение идёт через `ClientManager`, шаги
с SQL пропускаются.

Статусы: ✅ работает, ⚠️ работает с оговоркой, ❌ сломано, ⛔ не проверялось.

## Что работает

| База | Образ | Статус | Что проверено |
|---|---|---|---|
| SQLite | — (файл) | ✅ | движок в процессе (`node:sqlite`), ничего ставить не нужно: connect, ping, create+insert, select, список таблиц |
| DuckDB | — (файл) | ✅ | connect, ping, create+insert, select, список таблиц |
| PostgreSQL | `postgres:16-alpine` | ✅ | connect, ping, DDL+INSERT, SELECT, список баз, таблицы в `public` |
| Redis | `redis:7-alpine` | ✅ | connect, ping, список БД, раскрытие `db0`, SCAN ключей, ключи в дереве; `SET`/`GET` через коннектор (было сломано: аргументы уезжали одним массивом, см. «Что починили») |
| MongoDB | `mongo:8` | ✅ | connect, ping, список БД, раскрытие БД, коллекция `items` в дереве |
| RabbitMQ | `rabbitmq:3-management-alpine` | ✅ | connect, ping, дерево Queues/Exchanges, объявленная очередь видна |
| S3 | `bitnamilegacy/minio:latest` — MinIO DEVELOPMENT.2025-05-24T17-08-30Z, arm64 | ✅ | connect, ping, дерево бакетов и объектов, **полный оборот файла**: создание бакета, upload, листинг, download с побайтовым совпадением, чтение в память, copy, delete |
| ZooKeeper | `zookeeper:3.9` | ✅ | connect, ping, дерево от `/`, созданный znode виден |
| Greenplum | `datagrip/greenplum:6.8` (Greenplum 6.8.1, PostgreSQL 9.4) | ✅ | тот же коннектор и диалект, что у PostgreSQL: connect, ping, DDL+INSERT, INSERT с bind-параметрами, SELECT, UPDATE, DELETE, скрипт из двух statement'ов, список таблиц и колонок, `pg_stat_activity`, `pg_settings` (327 параметров), текст ошибки сервера. Оговорка: в Greenplum база `postgres` помечена `datistemplate`, поэтому в списке баз её нет — это правило диалекта, а не дефект |
| etcd | `quay.io/coreos/etcd:v3.5.17` | ✅ | connect через v3 JSON-gateway, `/health`, `/version`, `put`/`get`/`del`/`keys` в редакторе, запись и чтение с base64-ключами, префиксный диапазон, перезапись ключа с ростом revision, внятная ошибка на SQL-запрос, отсутствующий ключ — пустой результат |
| Neo4j | `neo4j:5` | ✅ | connect, ping, CREATE/SELECT (Cypher), дерево Databases/Labels/Relationship Types |
| Kafka | `apache/kafka:3.7.0` (KRaft) | ✅ | connect, ping, дерево Topics/Consumer Groups, созданный топик виден |
| Cassandra | `cassandra:4.1` | ✅ | connect, ping, `CREATE TABLE` + `INSERT` одним скриптом, `SELECT` с bind-параметрами, список keyspace, дерево keyspace → Table/View → таблицы → колонки с типами и признаком ключа, генерация `CREATE TABLE` из дерева проверена на сервере |
| ScyllaDB | `scylladb/scylla:6.2` | ✅ | connect, ping, весь CQL из строки Cassandra, плюс `BEGIN BATCH … APPLY BATCH` (в том числе UNLOGGED), counter-таблица, коллекции list/map, вторичный индекс, авторизация (суперпользователь, своя роль, отказ по паролю и по правам), кластер из двух нод (RF=2, чтение с другой ноды, пропуск мёртвой точки), TLS с клиентским сертификатом и отказ без него |
| ElasticSearch / OpenSearch | `opensearchproject/opensearch:2` | ✅ | connect, ping, дерево Index/Query, индексы видны |
| TDengine | `tdengine/tdengine:3.3.6.0` | ✅ | connect, ping, CREATE DATABASE, список баз и таблиц |
| ClickHouse | `clickhouse/clickhouse-server:24-alpine` | ⚠️ | connect, ping, CREATE/INSERT/SELECT, список баз и таблиц, дерево. Мультизапросы не поддерживаются (ограничение ClickHouse по HTTP) — один statement за вызов |
| SMB | `dperson/samba` (Samba 4.13) | ✅ | connect по NTLMv2 (логин, неверный пароль, несуществующая шара, мёртвый порт — все четыре случая дают внятную ошибку в ветке), листинг шары и вложенной папки, создание папки, запись и чтение файла, потоковая запись и вычитка, `stat` с размером и признаком каталога, удаление файла и папки, отказ на SQL-запрос, бейдж offline на недоступном хосте |
| FTP | `stilliard/pure-ftpd` (amd64) | ✅ | connect, ping, листинг каталога, файл виден в дереве |
| SSH | `linuxserver/openssh-server` | ✅ | connect через ClientManager, листинг `/` (28 записей), вход в каталог |

## Не проверялось

| База | Образ | Статус | Что проверено |
|---|---|---|---|

## Повторная проверка после типизации

Проход по `strict` затронул 161 файл, поэтому коннекторы прогнаны заново, тем же
Раннером (вне репозитория): SQLite, PostgreSQL, Redis, MongoDB, Cassandra — по 9/9 шагов.
Нашлось два дефекта, к типам отношения не имеющих: `SET` в Redis не работал никогда
(аргументы передавались одним массивом), и `end()` не закрывал сокет; в Mongo оставался
`console.log`. Плюс сам smoke-скрипт считал провал `list tables` ошибкой для баз без таблиц.

## Что починили по дороге

Проверка нашла шесть настоящих дефектов, все исправлены:

1. **SQLite: падение всего extension host на любой ошибке SQL.** `SqliteConnection`
   выпускал событие `error` на только что созданном `EventEmitter`, когда вызывающий
   передал callback. Событие `error` без подписчика в Node — это `ERR_UNHANDLED_ERROR`,
   то есть падение процесса. Теперь ошибка уходит в callback, а событие — только для
   потокового пути, где на него подписаны.
2. **FTP: раскрытие подключения падало** с `connectionNode.getConnectId is not a function`.
   Верхний узел FTP хранит в `parent` сохранённый дескриптор подключения, а это не `Node`,
   но `FtpBaseNode.getClient` передавал его в `ConnectionManager`. Теперь поднимаемся до
   узла, с которого открывается подключение.
3. **FTP: вечное ожидание при обрыве.** `connect()` завершался только по `ready` или
   `error`; если сервер закрывал сокет во время рукопожатия, приходил только `close` —
   дерево крутило спиннер бесконечно. Теперь `close` тоже завершает попытку.
4. **SSH: сохранённое подключение роняло всё дерево.** У обычного SSH-подключения нет
   вложенного `ssh`-конфига (host/port/user лежат в корне), а провайдер безусловно читал
   `connectInfo.ssh.key`. Теперь конфиг собирается из полей верхнего уровня.
5. **TDengine: не работал список таблиц.** Диалект использовал алиасы `comment` и `rows`,
   а это зарезервированные слова в TDengine 3.3.x — `showTables` падал с синтаксической
   ошибкой. Алиасы взяты в обратные кавычки.
6. **Логирование.** Канал вывода писал строку на каждый запрос всегда; теперь это
   настройка `dbclient-config.logLevel` (по умолчанию `off`).

## Что проверить не удалось

| База | Причина |
|---|---|
| MySQL / MariaDB | исключено по просьбе: считаем уже проверенным |
| Microsoft SQL Server | образ `mcr.microsoft.com/mssql/server:2022-latest` есть только под amd64; под эмуляцией на arm64 `sqlservr` падает с segfault (qemu), до подключения дело не доходит |
| Oracle | образ `container-registry.oracle.com` требует логина в реестр; под arm64 недоступен |


Эти коннекторы не сломаны — они просто не проверены в этом окружении. Первое, что стоит
сделать на машине с amd64 или с доступом к реестрам: прогнать MSSQL и Oracle тем же
тем же раннером.

## Как поднимался MinIO для S3

```bash
docker run -d --name minio-smoke -p 59000:9000 -p 59001:9001 \
  -e MINIO_ROOT_USER=airdb -e MINIO_ROOT_PASSWORD=airdb123456 bitnamilegacy/minio:latest
```

Параметры подключения в расширении: URL/endpoint `http://127.0.0.1:59000`, access key
`airdb`, secret `airdb123456`, region `us-east-1`, path-style включён.

Версия сервера: `minio version DEVELOPMENT.2025-05-24T17-08-30Z`, `go1.24.2 linux/arm64`.
Официальные `minio/minio` и `quay.io/minio/minio` анонимно не отдаются (pull access denied
и 401 соответственно), `bitnamilegacy/minio` — это тот же бинарник MinIO, не эмулятор.

Проверено дважды, повторный прогон проходит на уже существующем бакете (MinIO отвечает
`BucketAlreadyOwnedByYou`, харнесс это учитывает).

## Оговорки

- S3: официальный образ `minio/minio` реестр отдаёт только с логином, `quay.io/minio/minio`
  отвечает 401, поэтому MinIO поднимали из `bitnamilegacy/minio` — это тот же сервер MinIO,
  а не эмулятор. Проверен полный оборот файла через код коннектора (см. таблицу выше);
  отдельно, до этого, листинг проверялся на LocalStack.
- ElasticSearch: поле `URL` в форме включает порт, отдельное поле `port` для ES
  игнорируется — это устройство коннектора, не баг.
- MongoDB: у узла коллекции намеренно нет детей (`MongoTableNode.getChildren()` возвращает
  пустой список), документы открываются в панели. Поэтому «раскрытие на два уровня»
  останавливается на списке коллекций.
- ClickHouse: `CREATE TABLE ...; INSERT ...` в одном вызове не пройдёт — сервер запрещает
  мультизапросы по HTTP. Через редактор запросов statements выполняются по одному.

## Reliability Task 01 strict live checks

Each suite used a separate temporary Docker container with the loopback port from
`test/live/docker-compose.yml`. Both containers and their newly pulled images were
removed after testing.

| Connector | Image and engine | Result |
|---|---|---|
| ClickHouse | `clickhouse/clickhouse-server:25.3`, 25.3.14.14 | `node test/live/run.js --only clickhouse25 --strict` passed all 10 steps. |
| Neo4j | `neo4j:5`, 5.26.35 | `node test/live/run.js --only neo4j5 --strict` passed all 10 steps. |
| Kafka | — | Unverified for Task 01. The strict runner has no matching suite. |
| S3 | — | Unverified for Task 01. The strict runner has no matching suite. |
| ZooKeeper | — | Unverified for Task 01. The strict runner has no matching suite. |

## Reliability Task 03 query routing

| Fixture | Result |
|---|---|
| PostgreSQL 17.12, `postgres:17-alpine` | `node test/live/run.js --only pg17 --strict` passed all 25 steps. With the selected-child fixture, `node test/live/queryTargets.js` opened New Query from postgres, selected template1 and read template1 from `current_database()`. Cancellation preserved the active child and panel count. |
| PostgreSQL 17.12 in the Windows Extension Development Host | On the temporary airdb profile, Open Query offered postgres. The query returned postgres in its originating tab. Dismissing the second picker retained the result and the single Query tab. The loopback container and the image pulled for this run were released. |
| SQLite 3.53.4, Node 24.22.1 | `node test/live/run.js --only sqlite --strict` passed all 11 steps. Separately, the Windows Extension Development Host opened a temporary SQLite profile with no port. The first SELECT returned the fixture row (1, One) in the original Query webview, with exactly one Query tab. |

## Reliability Task 04 concurrent schema routing

Each command ran against its own disposable loopback fixture. With each engine,
the two queries ran concurrently 50 times per order, beginning with a cold pool
in each order. Both scripts asserted the returned schema or database for every
request.

| Fixture | Result |
|---|---|
| PostgreSQL 17.12, `postgres:17-alpine` | `node test/live/run.js --only pg17 --strict` passed 25 steps. `node test/live/queryTargets.js` verified `current_schema()` for public and pg_catalog and repeated the template1 selection and cancellation check. |
| MySQL 8.4.13, `mysql:8.4` | `node test/live/run.js --only mysql84 --strict` passed 11 steps. `node test/live/queryTargets.js --only mysql84` verified `SELECT DATABASE()` for airdb_reg and airdb_peer. |

The MySQL readiness check connected as root@% over TCP with TLS required inside
the container. This warmed the server authentication cache before the suite.
A separate cold mysql2 connection without TLS failed with
`PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`. The routing result covers the warmed fixture.
No driver security options were changed. The containers and the images pulled
for these runs were released.

### Stop during pagination

The controller repeated the PostgreSQL 17.12 strict suite (25 steps) and
queryTargets (50 pairs per order plus template1) with the review fixes. In
the Windows VS Code 1.151.0 Extension Development Host, two tabs had blocked
requests on public and peer. On cc86375f, Stop left the public page loading
after 4.5 seconds. On the rebuilt extension, Stop during public pagination
cleared its spinner before either lock was released. After the locks were
released, the original peer workspace received the row (peer, sibling-result).

On the same revision, the controller repeated the MySQL 8.4.13 strict suite
and queryTargets after the root@% TLS readiness check. All 11 steps and 50
pairs in each order passed. Both live fixtures and their images were released.

## Reliability Task 05 transaction acknowledgements

On Windows with Node 24.22.1, each fixture passed its strict live suite.
The separate `node test/live/commitOutcome.js --only <suite>` check used the
real QueryUnit to save a row, reject a duplicate batch, verify that its first
statement had rolled back and save again. On engines with deferred constraints
it also verified that COMMIT rejected a bad foreign key and retained the
previously committed row.

| Fixture | Suite | Strict steps | Transaction check |
|---|---|---|---|
| SQLite 3.53.4, node:sqlite | sqlite | 11 | Passed including deferred foreign key |
| DuckDB 1.4.4 | duckdb | 11 | Passed |
| PostgreSQL 17.12, `postgres:17-alpine` | pg17 | 25 | Passed including deferred foreign key |
| MySQL 8.4.13, `mysql:8.4` | mysql84 | 11 | Passed after the same TLS readiness check as Task 04 |
| Oracle Free 23.26.4.0.0, `gvenzl/oracle-free:23-slim` | oracle23 | 12 | Passed including deferred foreign key |

In separate temporary VS Code 1.151.0 Extension Development Host profiles,
the SQLite and PostgreSQL result grids showed the deferred foreign key error.
The unsaved value remained editable and an independent read still returned
`One`. Correcting the edit to `Two` and saving again persisted it. Each server
ran alone on loopback. The disposable containers and their test images were
released after the checks. Lost acknowledgements were simulated in unit tests.

## Reliability Task 06 backup and restore

Windows Node 24.22.1 with SQLite 3.53.4 passed all 11 steps of
`npm run test:live -- --only sqlite --strict` with no skips. The separate
`node test/dumpRoundTrip.test.js` suite passed 16 cases. It restored tables,
a view and a trigger into a new database, compared rows and storage classes,
and exercised failed reads, failed writes, failed replacement and cancellation
during the final write. A separate run with two simultaneous dumps of a
temporary SQLite database closed both operation sessions and left the ordinary
session open. Both files restored successfully.

On Ubuntu 26.04 under WSL the controller ran MySQL and mysqldump 8.4.13
against a disposable database using the staged code at tree `758badd1`.
The external client reported success once. A second attempt against an
unknown database (1049) preserved the complete first backup and left no
option or temporary dump file. Restoring that backup reproduced all three
rows, including zero, empty text and NULL.

### Task 06 review fixes

On Windows Node 24.22.1 the SQLite 3.53.4 strict suite passed all 11 steps.
All 18 dump cases passed. After restoring a table with both stored and virtual
generated columns, changing the inputs recalculated the two results. The
original C05 and C06 checks also passed with the untyped C05 node.

On Ubuntu 26.04 under WSL, the in-process MySQL 8.4.13 dump failed on
`37916c1d` with error 1064 while reading the table named `group`. The
controller repeated the restore with tree `706ef568`. Three mixed rows,
the empty table and the table named `group` with a column named `order`
and another containing a backtick all restored successfully.

## Reliability Task 07 profile closure

On Windows, Node 24.22.1 with SQLite 3.53.4 passed all 11 steps of
`npm run test:live -- --only sqlite --strict` against a disposable file.
The lifecycle tests also exercised active deletion, delayed connections,
interrupted COMMIT, probes, multiple schemas, exact operation cancellation,
and sibling profiles on the same endpoint.

In VS Code 1.151.0, Close Connection preserved unsaved SQL in the old Query
tab. Trying INSERT there showed an error and the SQLite file still held
one row. Open Connection followed by Open Query opened a fresh tab where
SELECT returned `reopened-ok`. A loopback ssh2 server delayed its SFTP
acknowledgement until after close. The cancelled login was rejected, and
both the sibling profile and a fresh login answered REALPATH.

### Task 07 review fixes

In VS Code 1.151.0, Run All SQL on a saved query under the unavailable
schema path `reports/2026` displayed an error. The active sibling SQLite
database kept its single row. Before the fix the same action inserted
a second row. The strict SQLite 3.53.4 suite passed 11/11 steps again
on Windows Node 24.22.1 with an isolated database.

With two profiles on a loopback ssh2 server, closing one during READDIR
rejected the request. The server counted two logins and one read, down
from three logins and two reads. The other profile and a fresh login
both answered REALPATH. A delayed module stub exercised the Oracle
adapter's real connect and end methods. The late handle closed exactly
once. No live Oracle server was involved in this check.

## Task 08 · Credential persistence

In VS Code 1.151.0 on Windows, the real connection form authenticated
against a loopback HTTP fixture using a generated Elasticsearch token.
After restart, both startup version requests carried the token before
the form was submitted again. The public profile, config export and 46
log files contained no token.

A second run started with two profiles containing plaintext tokens from
the earlier 3.x save path. The first export omitted both tokens. Saving
each profile separately preserved the other profile's credentials.
Both profiles authenticated after restart. The final public profiles
and 69 log files contained neither token. These checks exercised local
credential storage and HTTP authentication without a live Elasticsearch cluster.

In the same host, an existing RabbitMQ management URL appeared in a
masked field. The form rejected embedded credentials before opening a
network session and stayed open for correction.

### Task 08 review fix

In VS Code 1.151.0 on Windows, opening a second MySQL profile in the
same Edit Connection tab and enabling its SSH tunnel revealed the first
profile's test password before the fix. After the rebuild, the second
profile opened with a blank tunnel password.

## Task 09 · Editing connection profiles

In a Windows VS Code 1.151.0 Extension Development Host, editing one
name in Edit Connection Config and reopening the file kept both SQLite
profiles. Saving an empty object left both records intact. An older
config tab could not overwrite a newer form edit, even when the two
edits targeted different profiles.

In the opposite order the form displayed a conflict, retained the
typed name, and a fresh export showed the name saved through config.
A separate loopback HTTP check authenticated with the saved Elasticsearch
token after restart. No token appeared in the public state, export or
logs. Unit tests simulated a locked keychain, failed state writes and a
failed restore.
A second run created a SQLite connection through Add Connection.
After a JSON rename and reopen, the export retained all three IDs,
including the new UUID.

## Task 10 · SQL text and ordered execution

The strict SQLite suite passed 11 steps. In the Windows VS Code 1.151.0
Extension Development Host, a SQLite workspace query returned both the
multiline literal (including its line starting with `--`) and the quoted
`DELIMITER $$` text intact. Run All SQL stopped at a missing table.
A separate BEGIN, INSERT, UPDATE and ROLLBACK sequence left only the
original row and the row inserted after the rollback.

PostgreSQL 17.12 passed 25 strict steps, the schema routing check with
50 pairs in both orders, and the commit outcome check. In the same
development host, a dollar-quoted DO block stored the exact multiline
value. The server showed the following `pg_sleep(8)` running. After
Cancel and an 8.5 second wait the final INSERT had not run.

MySQL 8.4.13 passed 11 strict steps and 50 schema pairs in both orders.
Open Query on the child database `airdb_reg` selected it for both the
workspace and a separate SQL file. Run All SQL created and called a
procedure with `DELIMITER $$`, reset the separator and inserted the last
row. The three values matched, including the embedded `;$$`, the line
starting with `--` and the literal `DELIMITER //`.

## Task 11 · SQL Server transaction ownership

On December 17, 2026, SQL Server 2022 CU28 GDR (16.0.4335.5,
`mcr.microsoft.com/mssql/server:2022-latest`) passed 26 of 26 strict
steps twice. A grid transaction retained SPID 80 before and after the
write. A concurrent read used a different SPID with no open transaction.
A duplicate key in the second statement rolled back the first insert.
The editor retained its session through `BEGIN TRAN` and `ROLLBACK`
both in a single script and across separate editor runs. Both rollbacks
left no new row. Unit tests simulated a lost commit acknowledgement,
a rejected rollback and profile retirement during commit.

Separate strict runs passed on Cassandra 5.0.9 (`cassandra:5.0`, 13/13),
TDengine 3.3.6.0 (`tdengine/tdengine:3.3.6.0`, 9/9) and Neo4j 5.26.35
(`neo4j:5`, 10/10). Unit tests verified that these adapters reject
atomic saves before sending any statements. Each live suite used its
own disposable container, one at a time.

### Task 11 review fixes

On SQL Server 2022 (16.0.4335.5) the expanded strict suite passed
26 of 26 steps. The same SPID 52 reported `tempdb` with a temporary
table in one editor, then `master` with no such table in another. The
next grid transaction also saw `master` and no temporary table.

After the only socket was closed during an open transaction, each queued
write displayed a warning and an independent read found zero inserted
rows. Closing a tab while its write waited behind another editor's
`WAITFOR` left the table empty as well. In the Windows VS Code Extension
Development Host two committed rows survived a rollback, a separate
manual transaction and closing an editor with an open transaction.
An independent `sqlcmd` check confirmed the final count of two.

## Task 12 · TLS verification

On December 17, 2026, each disposable server ran separately on loopback.
All strict steps passed without skips. PostgreSQL, MySQL, Redis and MongoDB
each rejected the untrusted certificate by default, connected with the
temporary CA and connected with verification explicitly disabled.

| Server and image | Strict steps | TLS probes |
|---|---|---|
| PostgreSQL 17.12, `postgres:17-alpine` | 25/25 | 5/5, including client credentials and a separate plain session |
| MySQL 8.4.13, `mysql:8.4` | 11/11 | 4/4, including a client certificate and a negotiated cipher |
| Redis 7.4.12, `redis:7.4-alpine` | 16/16 | 4/4, including SET and GET |
| MongoDB 7.0.50, `mongo:7` | 11/11 | 5/5, including a plain session and a missing CA file |
| SQL Server 2022 16.0.4335.5, `mcr.microsoft.com/mssql/server:2022-latest` | 26/26 | 3/3 self-signed and 5/5 private CA |

SQL Server rejected its self-signed certificate with verification omitted
or enabled. With `sslVerify: false`, the server reported `encrypt_option = TRUE`.
A separate SQL Server 2022 CU28 GDR run with a private CA passed all 26
strict steps again. With `caPath`, both omitted and explicit verification
returned `encrypt_option = TRUE`. Both rejected the certificate without
`caPath`. Explicit opt-out also returned `TRUE`. The system trust store
remained unchanged.

MySQL readiness used a prior TLS login with `--ssl-mode=REQUIRED`, so
these results do not cover a cold non-TLS login.

In the Windows VS Code Extension Development Host, encrypted MySQL and
SQL Server profiles with no verification setting opened with verification
on. Both displayed a warning after switching verification off. Profiles
saved with verification off reopened with the switch off and the warning
visible.

## SQL Server connection loss during the first editor script

On December 17, 2026, SQL Server 2022 CU28 GDR (16.0.4335.5,
`mcr.microsoft.com/mssql/server:2022-latest`) passed all 27 strict steps.
Closing the socket during `WAITFOR` after `BEGIN TRAN` and an insert
blocked the same editor's queued insert. Another editor ran normally.
An independent reproduction closed the only socket in the pool. Both
runs reported errors and `sqlcmd` found zero persisted rows.

The same fixture rejected the untrusted TLS certificate with verification
enabled or omitted. SPID 71 returned from `tempdb` to `master` without
the previous editor's temporary table. Neither queued write after an idle
transaction loss reached the table. Closing a waiting panel also left
zero rows. In the Windows VS Code Extension Development Host, manual
statements reused SPID 71. After rollback and closing an editor with an
open transaction, `sqlcmd` found only the two committed rows.

## Backup cleanup after an early query failure

On December 17, 2026, all 24 dump tests passed on Windows and Linux.
SQLite passed 11 strict steps on both systems. The Windows run used
Node 24.22.1 with SQLite 3.53.4. With a delayed file open, a failed
SELECT returned its error after the writer closed. No temporary file
remained. A previous backup kept its original bytes, and a missing
destination stayed absent. In the Windows VS Code Extension Development
Host, a SQLite backup restored correctly and a disappearing source
left the previous backup intact.

On Ubuntu under WSL, the built-in exporter and `mysqldump` each
restored three matching rows from a disposable MySQL 8.4.13 server,
including zero, an empty string and NULL. The built-in exporter also
restored an empty table. A `mysqldump` request for a missing database
left the previous backup intact.

## PostgreSQL RETURNING

On December 17, 2026, PostgreSQL 17.12 (`postgres:17-alpine`) passed
all 29 steps of `npm run test:live -- --only pg17 --strict` on Windows.
The disposable fixture was removed. The PostgreSQL audit received
`[{id:3}]`. Its original picker stub failed on the newer object labels.
Updating just that stub gave zero failed checks.

In the VS Code 1.151.0 Extension Development Host, New Query showed
inserted row 314 and a read-only result of 105 rows from a writable CTE.
An UPDATE RETURNING with no matches cleared the rows and kept the column
header. An ordinary UPDATE reported “Affected 1 Rows.” Running saved SQL
in a second panel showed 315 in a column named `affectedRows` beside
`separate-result-315`. Neither read-only grid offered export or pagination.
The second panel offered Run and column selection with no editing, filter
or sort controls. A separate PostgreSQL session confirmed the stored
values and exactly five statement trigger calls for the five commands.

## Local VSIX and DuckDB

December 17, 2026. Windows x64, Node 24.22.1, npm 11.19.1 and VS Code 1.151.0.
In a disposable checkout, SQLite 3.53.4 and DuckDB 1.4.5 each passed all 11
steps with `--strict`, with no skipped suites. Both engines committed a valid
batch, rolled back a duplicate batch and saved again. SQLite also rejected a
deferred foreign key at COMMIT. The DuckDB native test covered mixed bindings,
binary data, TIME, dates, bigint, failed SQL and two sessions sharing one file.
Committed changes reached the other session. Rollback and independent close
preserved the surviving session.

The local Windows package had 4,633 files (23.82 MB reported by VSCE). Its
manifest specified win32-x64. The smoke test loaded all nine webpack external
drivers from outside the checkout. A missing entry point failed activation.
After restoration the real extension host registered `dbclient.connection.add`.
A separate fresh development host opened the sidebar and returned 1 and the
seeded value from SQLite.

Installing that VSIX into an empty extensions directory also passed the Windows
desktop checks. DuckDB displayed TIME 12:34:56, exact bigint 9007199254740993,
and read-only INSERT RETURNING and UPDATE Count grids. On reopen the file held
exactly one insert and one update. SQLite recovered from a rejected foreign key,
restored a backup and preserved the previous backup after a failed export.
PostgreSQL 17.12 passed 29 strict steps and recorded five statement triggers for
five commands. Stop left the sibling query intact. Cancelling database selection
kept the original query.

Linux x64 passed both strict suites (11 steps each) and both transaction checks.
The linux-x64 VSIX contained 4,633 files (32.59 MB). The same isolated smoke
passed, including the missing entry control, external module loads, activation,
command registration and SQLite result. A clean installation in VS Code 1.151.0
also passed SQLite and DuckDB desktop checks. TIME and bigint were exact, both
write grids were read-only and an independent reopen confirmed the two writes.

The root npm audit reported 17 moderate findings across the full tree and seven
moderate findings with `--omit=dev`. Neither result included a high or critical
finding. Production chains involve officegen (archiver, glob) and TDengine
(uuid). The full tree also includes CSS selector parsing and glob matching in
the localization, webpack and VSCE tools. Proposed forced changes included
downgrades. None were applied.

The Windows production build retained five optional MongoDB warnings for
Kerberos, Zstandard, AWS credentials, GCP metadata and SOCKS. Those optional
features were not verified. The three webview warnings concern bundle sizes,
entrypoint sizes and performance. The app entrypoint measured 4.78 MiB,
including 3.26 MiB of vendor code. VSCE also warned about the file count of
external drivers. Distribution remains blocked pending the rights review in
[DEVELOP.md](DEVELOP.md).

### Empty DuckDB results and missing native modules

On December 17, 2026, the updated Windows and Linux x64 packages passed the
installed VS Code checks. After a populated result, an UPDATE RETURNING that
matched no rows cleared the grid and kept the `empty_field` header. An independent
reopen verified the stored rows. The mounted workspace regression also retained
two distinct headers for a duplicate alias and a zero total. The strict DuckDB
suite passed all 11 steps and the transaction checks passed on both platforms.

The archive checks independently removed the entry point and the native DuckDB
binding in temporary copies. The extension failed activation without its entry
point. With only `duckdb.node` missing, activation and command registration still
worked and driver loading failed on that specific file. Restoring the file let
all nine external drivers load. The intact VSIX passed the SQLite sidebar query.

## Post-review database checks on December 17, 2026

The source tree for these checks was `816fc0aad5f77827424d88603d4db28b622d7e49`.
The tests used temporary SQLite and DuckDB files and disposable PostgreSQL
17.12 (`postgres:17-alpine`) and MySQL 8.4.13 (`mysql:8.4`) servers, one
server at a time. Both test containers and images were removed. All database-specific
commands below require the fixtures described in [the live test guide](test/live/README.md).
For MySQL, create an empty `airdb_peer` database in the disposable fixture
before running the paired reads. The PostgreSQL fixture uses its default port
mapping from the live suite. Run each server probe while its fixture is up.

```sh
for db in sqlite duckdb pg17 mysql84
do
    npm run test:live -- --only "$db" --strict
    node test/live/commitOutcome.js --only "$db"
    node test/live/gridIsolation.js --only "$db"
done
node test/live/queryTargets.js
node test/live/queryTargets.js --only mysql84
node test/live/mysqlRestore.js
```

| Engine | Strict steps passed | Additional evidence |
| --- | ---: | --- |
| SQLite | 11 | Deferred constraint failure, rollback, retry and isolated grid save |
| DuckDB | 11 | Rollback, retry, isolated save and independent file reader |
| PostgreSQL 17.12 | 29 | Deferred failure, isolation, rollback, retry, schema selection and database picker |
| MySQL 8.4.13 | 11 | Isolation, rollback, retry, database selection and actual restore |

Each strict run reported zero failures and zero skips. Both network engines
returned the correct markers for 50 paired reads in each order. With the
editor's first row changed from 10 to 11 and a grid updating the second row
from 20 to 21, another connection saw 10 and 21 both before and after the
manual rollback. In PostgreSQL an aborted transaction failed visibly for
`COMMIT`, `commit`, `COMMIT WORK`, a commented `END`, a commented
`commit transaction;` and `END WORK`. An intentional rollback succeeded.

Four additional MySQL fixtures failed on the earlier code. Import through
the server's own client now reproduced virtual and stored generated columns,
invisible values, BIT(1), BIT(16), BIT(63) and four-byte UTF-8 text. During
the same fix round a separate MySQL TLS fixture verified the built-in dump
path with a client certificate and trusted CA. The probe simulated availability
of the external executable. A missing trust anchor failed, preserved the old
file and left no staging file. A DuckDB export for a missing table likewise
preserved the original. A valid JSON export retained 9007199254740993 as a
decimal string.

A production extension host on Windows opened two PostgreSQL schemas named
`a:b` and `ab` in independent tabs. A legacy SQL file with a shared directory
name did not open when the user cancelled the association. Confirming `a:b`
ran against the intended marker. The next host restored all nested rows and
returned the same marker without asking again. The SQL file was byte-identical.
A file with an unresolved owner must be reopened from its loaded target.
In separate UI probes, an error on SQLite B did not redirect a pending edit
from A, and `INSERT INTO dst(n) SELECT n FROM src RETURNING n` stored 100
rows for 100 inputs, down from 101 on the earlier build.

### Session-local SQLite rows and single MySQL routines

On December 17, 2026, a second check used an on-disk SQLite file with
`main.scratch` and a TEMP table of the same name and primary key. Before
the change, a SELECT on the temporary table produced an ordinary result.
Afterward, the production extension host displayed the temporary value
as read-only and exposed no editor. A second reader still saw the original
permanent value. The test made no attempt to overwrite a user table.
The driver test covers an attached database, a mixed join and a regular
table after removing the shadow. Only non-main column origins trigger this
additional restriction.

MySQL 8.4.13 (`mysql:8.4`) passed all 11 strict steps with zero skips.
`node test/live/mysqlRestore.js` now also creates a procedure and a function,
exports each on its own, drops it, restores it and checks its result. Both
returned 73 before and after restore. The driver returned a decimal string
for the routine result. The test compares that representation explicitly.
All four earlier data cases, transaction isolation and both lookup orders
passed again. The disposable database, container and image were removed.
