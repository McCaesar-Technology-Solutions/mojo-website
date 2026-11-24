#!/usr/bin/env bash
# CP-A05.29 — approval lifecycle + browser smoke on isolated fixtures.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PMS_ROOT="/Users/gideon/Documents/web design projects/mojo-pms-cp-a05-26"

# Reuse disposable DBs from CP-A05.28 when present; otherwise create them.
PGBIN="/opt/homebrew/opt/postgresql@16/bin"
export PGHOST=127.0.0.1 PGPORT=55322 PGUSER=postgres PGPASSWORD=postgres
if [[ "$("$PGBIN/psql" -d postgres -tA -c "select count(*) from pg_database where datname in ('a0528_web','a0528_pms')")" != "2" ]]; then
  bash "$ROOT/scripts/cp-a05-28-isolated-setup.sh"
fi

echo "=== Approval lifecycle ==="
(
  cd "$PMS_ROOT"
  npx --yes tsx --tsconfig tsconfig.json "$ROOT/scripts/cp-a05-29-approval-lifecycle.ts"
)

echo "=== Browser smoke ==="
node "$ROOT/scripts/cp-a05-29-browser-smoke.mjs"

echo "=== CP-A05.29 complete ==="
