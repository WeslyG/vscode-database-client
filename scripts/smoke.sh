#!/usr/bin/env bash
# Runs scripts/smoke.js against a live server.
#
#   ./scripts/smoke.sh PostgreSQL '{"host":"127.0.0.1","port":5432,...}'
#
# The script is bundled first: some connectors are loaded with a dynamic import(),
# which CommonJS cannot intercept, and esbuild turns those into ordinary requires the
# same way the webpack build does. The bundle has to live inside the repository so
# npm packages resolve from ./node_modules.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .smoke
npx esbuild scripts/smoke.js \
  --bundle --platform=node --format=cjs --packages=external \
  --resolve-extensions=.ts,.js,.json --tsconfig=tsconfig.json \
  --outfile=.smoke/smoke.cjs --log-level=error
exec node -r ./test/testSetup.js .smoke/smoke.cjs "$@"
