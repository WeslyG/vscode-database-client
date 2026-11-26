# Проверка баз данных

Каждая база поднимается в Docker по одной, проверяется через тот же сервисный слой,
что использует дерево (`node scripts/smoke.js <dbType> '<json>'`), контейнер после
проверки удаляется вместе с образом.

Шаги проверки: подключение → ping → запись (DDL + INSERT) → чтение → список баз →
список таблиц.

Статусы: ✅ работает, ⚠️ работает с оговоркой, ❌ сломано, ⛔ не проверялось.

| База | Образ | Статус | Что проверено |
|---|---|---|---|
| SQLite | — (файл) | ✅ | connect, ping, create+insert, select, список таблиц |
| DuckDB | — (файл) | ✅ | connect, ping, create+insert, select, список таблиц |
| PostgreSQL | `postgres:16-alpine` | ✅ | connect, ping, DDL+INSERT, SELECT, список баз, список таблиц в `public` |
| Redis | `redis:7-alpine` | ✅ | connect, ping, список БД, раскрытие `db0`, SCAN ключей, ключи видны в дереве |
| SSH | `linuxserver/openssh-server` | ✅ | connect через ClientManager, листинг `/` (28 записей), вход в каталог. Починено: сохранённое SSH-подключение роняло всё дерево (`connectInfo.ssh` у него нет) |
| TDengine | `tdengine/tdengine:3.3.6.0` | ✅ | connect, ping, CREATE DATABASE, список баз и таблиц. Починено: алиасы `comment`/`rows` — зарезервированные слова, TDengine 3.3.6 отвергал `showTables`. На 3.3.0 коннектор сам отказывается работать (требует ≥3.3.2) |
| FTP | `stilliard/pure-ftpd` (amd64) | ✅ | connect, ping, листинг папки, файл `hello.txt` виден. По дороге починено два бага: падение на `getConnectId` при раскрытии и вечное ожидание при обрыве соединения |
| ElasticSearch / OpenSearch | `opensearchproject/opensearch:2` | ✅ | connect, ping, дерево: Index / Query, индексы видны. Поле URL в форме включает порт — отдельный port игнорируется |
| Kafka | `apache/kafka:3.7.0` (KRaft) | ✅ | connect, ping, дерево: Topics / Consumer Groups, созданный `smoke-topic` виден |
| Neo4j | `neo4j:5` | ✅ | connect, ping, CREATE/SELECT (Cypher), дерево: Databases / Labels / Relationship Types |
| ZooKeeper | `zookeeper:3.9` | ✅ | connect, ping, дерево от `/`, созданный `smoke-znode` виден |
| ClickHouse | `clickhouse/clickhouse-server:24-alpine` | ⚠️ | connect, ping, CREATE/INSERT/SELECT, список баз и таблиц, дерево. Мультизапросы не поддерживаются (ограничение ClickHouse по HTTP): один statement за вызов |
| S3 | `localstack/localstack:3` (S3 API) | ✅ | connect, ping, бакет `smoke-bucket` и объект `hello.txt` видны в дереве. MinIO в реестре недоступен (pull denied), поэтому S3-совместимый сервер — LocalStack |
| RabbitMQ | `rabbitmq:3-management-alpine` | ✅ | connect, ping, дерево: Queues/Exchanges, объявленная очередь `smoke-q` видна |
| MongoDB | `mongo:8` | ✅ | connect, ping, список БД, раскрытие БД, коллекция `items` видна в дереве (документы открываются в панели, у узла коллекции детей нет по устройству) |
