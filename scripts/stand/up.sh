#!/usr/bin/env bash
# A local stand for the Elasticsearch and S3 parts of the extension: one single-node
# Elasticsearch with two indices, and one MinIO with a bucket of ten objects.
#
#   ./scripts/stand/up.sh          start it (or bring it back up)
#   ./scripts/stand/down.sh        stop it, keep the data
#   ./scripts/stand/down.sh --wipe stop it and throw the data away
#
# Ports are not the defaults on purpose: 9200 and 9000 are often taken by something else.
set -euo pipefail

ES_PORT=${ES_PORT:-59200}
S3_PORT=${S3_PORT:-59000}
S3_USER=${S3_USER:-airdb}
S3_PASSWORD=${S3_PASSWORD:-airdb-secret}
S3_BUCKET=${S3_BUCKET:-demo}

here=$(cd "$(dirname "$0")" && pwd)
ES_URL="http://127.0.0.1:${ES_PORT}"
S3_URL="http://127.0.0.1:${S3_PORT}"

say() { printf '%s\n' "$*"; }

wait_for() {
    local what=$1 url=$2 tries=${3:-60}
    for _ in $(seq "$tries"); do
        if curl -fsS -o /dev/null "$url" 2>/dev/null; then return 0; fi
        sleep 2
    done
    say "$what did not answer at $url"
    return 1
}

# --- Elasticsearch ---------------------------------------------------------
if [ -z "$(docker ps -q -f name=^stand-es$)" ]; then
    if [ -z "$(docker ps -aq -f name=^stand-es$)" ]; then
        say "starting elasticsearch on :$ES_PORT"
        docker run -d --name stand-es \
            -p "${ES_PORT}:9200" \
            -e discovery.type=single-node \
            -e xpack.security.enabled=false \
            -e xpack.security.enrollment.enabled=false \
            -e ES_JAVA_OPTS="-Xms512m -Xmx512m" \
            -e cluster.name=airdb-stand \
            -v stand-es-data:/usr/share/elasticsearch/data \
            docker.elastic.co/elasticsearch/elasticsearch:8.15.3 >/dev/null
    else
        say "restarting elasticsearch"
        docker start stand-es >/dev/null
    fi
fi

say "waiting for elasticsearch"
wait_for elasticsearch "$ES_URL" 60

for index in products orders; do
    code=$(curl -s -o /dev/null -w '%{http_code}' -X PUT "$ES_URL/$index" \
        -H 'Content-Type: application/json' --data-binary "@${here}/es/${index}.json")
    case "$code" in
        200) say "created index $index" ;;
        400) say "index $index already exists, leaving it alone" ;;
        *)   say "could not create $index (HTTP $code)"; exit 1 ;;
    esac
done

# the bulk is idempotent: every document carries an _id, so re-running overwrites
result=$(curl -s -X POST "$ES_URL/_bulk" -H 'Content-Type: application/x-ndjson' \
    --data-binary "@${here}/es/bulk.ndjson")
if printf '%s' "$result" | grep -q '"errors":true'; then
    say "bulk load reported errors:"; printf '%s\n' "$result" | head -5; exit 1
fi
curl -s -X POST "$ES_URL/_refresh" >/dev/null
say "loaded documents: $(curl -s "$ES_URL/_cat/count?h=count")"

# --- MinIO -----------------------------------------------------------------
if [ -z "$(docker ps -q -f name=^stand-minio$)" ]; then
    if [ -z "$(docker ps -aq -f name=^stand-minio$)" ]; then
        say "starting minio on :$S3_PORT"
        docker run -d --name stand-minio \
            -p "${S3_PORT}:9000" \
            -e MINIO_ROOT_USER="$S3_USER" \
            -e MINIO_ROOT_PASSWORD="$S3_PASSWORD" \
            -v stand-minio-data:/bitnami/minio/data \
            bitnamilegacy/minio:latest >/dev/null
    else
        say "restarting minio"
        docker start stand-minio >/dev/null
    fi
fi

say "waiting for minio"
wait_for minio "$S3_URL/minio/health/live" 60

say "filling s3://$S3_BUCKET"
node "${here}/seed-s3.js" "$S3_URL" "$S3_USER" "$S3_PASSWORD" "$S3_BUCKET"

cat <<INFO

The stand is up.

Elasticsearch
  host        127.0.0.1:${ES_PORT}
  auth        none
  indices     products (6 documents), orders (5 documents)

MinIO / S3
  endpoint    ${S3_URL}
  access key  ${S3_USER}
  secret key  ${S3_PASSWORD}
  bucket      ${S3_BUCKET}  (10 objects, four prefixes)
  region      us-east-1
  path style  on, TLS off

This MinIO build ships no web console, so the extension is the browser. To look from a shell:

  docker exec stand-minio mc ls -r local/${S3_BUCKET}

INFO
