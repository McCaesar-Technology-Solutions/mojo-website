#!/usr/bin/env bash
# Isolated PMS → local website listing-map handshake. Does not load PMS .env.local.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PMS="$(cd "$ROOT/../Property Management System" && pwd)"
PGBIN="/opt/homebrew/opt/postgresql@16/bin"
export PGHOST=127.0.0.1
export PGPORT=55322
export PGUSER=postgres
export PGDATABASE=postgres
export PGPASSWORD=postgres
WEBSITE_PORT="${CP_A05_4_WEBSITE_PORT:-18080}"
ORIGIN="http://127.0.0.1:${WEBSITE_PORT}"
SECRET='cp-a05-4-local-handshake-secret'
PROPERTY_A='a0540000-0000-4000-8000-000000000101'
PROPERTY_B='a0540000-0000-4000-8000-000000000102'
LOG="$(mktemp "${TMPDIR:-/tmp}/cp-a05-4-vite.XXXXXX.log")"
VITE_PID=""

cleanup() {
  if [[ -n "$VITE_PID" ]] && kill -0 "$VITE_PID" 2>/dev/null; then
    kill "$VITE_PID" 2>/dev/null || true
    wait "$VITE_PID" 2>/dev/null || true
  fi
  "$PGBIN/psql" -v ON_ERROR_STOP=1 -f "$ROOT/scripts/cp-a05-4-cleanup-synthetic-listings.sql" >/dev/null
  rm -f "$LOG"
}
trap cleanup EXIT

cd "$ROOT"

if [[ "$(git rev-parse --abbrev-ref HEAD)" != "feat/category-inventory-foundation" ]]; then
  echo "unexpected website branch" >&2
  exit 1
fi

if grep -q '^PMS_SYNC_SECRET=' "$ROOT/.env.local" 2>/dev/null; then
  echo "normal .env.local must not contain PMS_SYNC_SECRET" >&2
  exit 1
fi

if ! grep -q '^VITE_SUPABASE_URL=http://127.0.0.1:55321' "$ROOT/.env.local"; then
  echo "website is not targeting local Supabase 55321" >&2
  exit 1
fi

applied="$("$PGBIN/psql" -tA -c "select count(*) from supabase_migrations.schema_migrations")"
if [[ "$applied" != "26" ]]; then
  echo "expected 26 local migrations, found $applied" >&2
  exit 1
fi
"$PGBIN/psql" -tA -c "select to_regclass('public.listing_category_maps')" | grep -q listing_category_maps

echo "kong_probe=$(curl -s -o /tmp/cp-a05-4-kong.json -w '%{http_code}' \
  -X POST 'http://127.0.0.1:55321/api/pms/listing-maps' \
  -H 'content-type: application/json' \
  -d '{"tenant":"production","active":false,"propertyId":"'"$PROPERTY_A"'"}')"
echo "kong_body=$(head -c 200 /tmp/cp-a05-4-kong.json)"

"$PGBIN/psql" -v ON_ERROR_STOP=1 -f "$ROOT/scripts/cp-a05-4-synthetic-listings.sql" >/dev/null

PMS_SYNC_SECRET="$SECRET" PMS_SYNC_TENANT=production \
  npm run dev -- --host 127.0.0.1 --port "$WEBSITE_PORT" --strictPort >"$LOG" 2>&1 &
VITE_PID=$!

ready=0
for _ in $(seq 1 60); do
  code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$ORIGIN/api/pms/listing-maps" \
    -H 'content-type: application/json' -d '{}' || true)"
  if [[ "$code" == "401" || "$code" == "400" ]]; then
    ready=1
    break
  fi
  if ! kill -0 "$VITE_PID" 2>/dev/null; then
    echo "website process exited; log:" >&2
    tail -n 80 "$LOG" >&2
    exit 1
  fi
  sleep 0.5
done
if [[ "$ready" != "1" ]]; then
  echo "website listing-maps route did not become ready; log:" >&2
  tail -n 80 "$LOG" >&2
  exit 1
fi
echo "website_ready=$ORIGIN status=$code"

# Confirm website process env does not contain production PMS URLs.
if grep -E 'mripcuamgpenktfexhmp|portal\.mojoapartmentsgh\.com' "$LOG"; then
  echo "website log mentioned production PMS hosts" >&2
  exit 1
fi

(
  cd "$PMS"
  env -u NEXT_PUBLIC_SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY -u WEBSITE_APP_URL \
    -u WEBSITE_SYNC_SECRET -u DEMO_MODE -u NEXT_PUBLIC_DEMO_MODE \
    CP_A05_4_ORIGIN="$ORIGIN" \
    CP_A05_4_SECRET="$SECRET" \
    CP_A05_4_PROPERTY_ID="$PROPERTY_A" \
    CP_A05_4_OTHER_PROPERTY_ID="$PROPERTY_B" \
    CP_A05_4_PGHOST=127.0.0.1 \
    CP_A05_4_PGPORT=55322 \
    CP_A05_4_PGUSER=postgres \
    CP_A05_4_PGPASSWORD=postgres \
    CP_A05_4_PGDATABASE=postgres \
    npx --yes tsx --tsconfig tsconfig.json scripts/cp-a05-4-local-listing-map-handshake.ts
)

echo '--- website db after handshake (pre-cleanup snapshot) ---'
"$PGBIN/psql" -P pager=off -c "
select property_id, pms_hotel_id, pms_category_id, sellable_unit_count, capacity_verified
from listing_category_maps
where property_id in ('$PROPERTY_A', '$PROPERTY_B');
select pg_get_constraintdef(oid) as gist
from pg_constraint where conname='availability_blocks_no_overlap';
select count(*) filter (where booking_mode='request') as request_mode,
       count(*) filter (where booking_mode<>'request') as other_mode
from properties;
select count(*) as bookings from bookings;
select count(*) as enquiries from enquiries;
"
