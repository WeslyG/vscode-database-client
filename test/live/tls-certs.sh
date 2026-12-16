#!/usr/bin/env bash
# A throwaway CA, a server certificate for 127.0.0.1, and a client certificate, for the TLS
# probes in this directory. Nothing here is a secret: the files live in .tls/, are valid for
# a day, and are regenerated whenever they are missing.
#
#   ./test/live/tls-certs.sh          create the certificates if they are not there
#   ./test/live/tls-certs.sh --force  recreate them
#
# This script only creates files. Start the server before running a probe (see README.md).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dir="$here/.tls"

if [[ "${1:-}" == "--force" ]]; then
    rm -rf "$dir"
fi
if [[ -f "$dir/ca.crt" && -f "$dir/server.crt" && -f "$dir/client.crt" ]]; then
    echo "certificates already in $dir"
    exit 0
fi

mkdir -p "$dir"
cd "$dir"

openssl req -x509 -newkey rsa:2048 -sha256 -days 1 -nodes \
    -keyout ca.key -out ca.crt -subj "/CN=airdb-live-ca" 2>/dev/null

openssl req -newkey rsa:2048 -sha256 -nodes \
    -keyout server.key -out server.csr -subj "/CN=127.0.0.1" 2>/dev/null
printf 'subjectAltName=IP:127.0.0.1,DNS:localhost\n' > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -days 1 -sha256 -extfile server.ext -out server.crt 2>/dev/null

openssl req -newkey rsa:2048 -sha256 -nodes \
    -keyout client.key -out client.csr -subj "/CN=airdb-client" 2>/dev/null
openssl x509 -req -in client.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -days 1 -sha256 -out client.crt 2>/dev/null

rm -f server.csr client.csr server.ext ca.srl

# PostgreSQL refuses a key that others can read; Redis and MySQL are happy with either, so
# the strict mode is the one to keep.
chmod 600 server.key
chmod 644 server.crt ca.crt client.crt client.key 2>/dev/null || true

echo "certificates written to $dir"
