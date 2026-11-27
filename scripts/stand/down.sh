#!/usr/bin/env bash
# Stops the stand. The data survives unless --wipe is passed.
set -euo pipefail

if [ "${1:-}" = "--wipe" ]; then
    docker rm -f stand-es stand-minio >/dev/null 2>&1 || true
    docker volume rm stand-es-data stand-minio-data >/dev/null 2>&1 || true
    echo "stand removed, data deleted"
else
    docker stop stand-es stand-minio >/dev/null 2>&1 || true
    echo "stand stopped, data kept (./scripts/stand/up.sh brings it back)"
fi
