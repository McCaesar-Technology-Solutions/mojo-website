#!/usr/bin/env bash
# CP-A05.28 orchestrator — isolated setup + PMS/website E2E. No push/deploy/hosted migrate.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PMS_ROOT="/Users/gideon/Documents/web design projects/mojo-pms-cp-a05-26"
ARTIFACT="${TMPDIR:-/tmp}/cp-a05-28-pms-artifact.json"
export WEBSITE_SYNC_SECRET='cp-a05-28-isolated-sync-secret'
export CP_A05_28_PMS_ARTIFACT="$ARTIFACT"

chmod +x "$ROOT/scripts/cp-a05-28-isolated-setup.sh"
bash "$ROOT/scripts/cp-a05-28-isolated-setup.sh"

echo "=== PMS E2E ==="
(
  cd "$PMS_ROOT"
  npx --yes tsx --tsconfig tsconfig.json scripts/cp-a05-28-isolated-e2e.ts
)

echo "=== Website E2E ==="
(
  cd "$ROOT"
  npx --yes tsx --tsconfig tsconfig.json scripts/cp-a05-28-website-e2e.ts
)

echo "=== CP-A05.28 orchestrator complete ==="
