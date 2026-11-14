#!/usr/bin/env bash
# Local PMS → website pricing POST against the Vite app, not Kong.
# Does not contact hosted databases or set public pricing flags to pms.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="/opt/homebrew/opt/postgresql@16/bin"
export PGHOST=127.0.0.1
export PGPORT=55322
export PGUSER=postgres
export PGDATABASE=postgres
export PGPASSWORD=postgres
WEBSITE_PORT="${CP_A05_17_WEBSITE_PORT:-18081}"
ORIGIN="http://127.0.0.1:${WEBSITE_PORT}"
SECRET='cp-a05-17-local-pricing-secret'
PROPERTY_A='a0540000-0000-4000-8000-000000000101'
PROPERTY_B='a0540000-0000-4000-8000-000000000102'
HOTEL='a0540000-0000-4000-8000-000000000002'
CATEGORY='a0540000-0000-4000-8000-000000000003'
BACKUP="$(mktemp "${TMPDIR:-/tmp}/mojo-55322-a05-17.XXXXXX")"
LOG="$(mktemp "${TMPDIR:-/tmp}/cp-a05-17-vite.XXXXXX.log")"
VITE_PID=""

cleanup() {
  if [[ -n "$VITE_PID" ]] && kill -0 "$VITE_PID" 2>/dev/null; then
    kill "$VITE_PID" 2>/dev/null || true
    wait "$VITE_PID" 2>/dev/null || true
  fi
  "$PGBIN/psql" -v ON_ERROR_STOP=1 -f "$ROOT/scripts/cp-a05-4-cleanup-synthetic-listings.sql" >/dev/null || true
  rm -f "$LOG"
}
trap cleanup EXIT

cd "$ROOT"

if [[ "$(git rev-parse --abbrev-ref HEAD)" != "feat/category-inventory-foundation" ]]; then
  echo "unexpected website branch" >&2
  exit 1
fi

if ! "$PGBIN/pg_isready" -h 127.0.0.1 -p 55322 >/dev/null 2>&1; then
  echo "local website postgres 55322 is not running" >&2
  exit 1
fi

echo "backup=$BACKUP"
"$PGBIN/pg_dump" -h 127.0.0.1 -p 55322 -U postgres -d postgres --schema=public --schema-only >"$BACKUP"

echo "applied_versions"
"$PGBIN/psql" -tA -c "select version from supabase_migrations.schema_migrations order by version;"

apply_if_missing() {
  local version="$1"
  local file="$2"
  local found
  found="$("$PGBIN/psql" -tA -c "select 1 from supabase_migrations.schema_migrations where version = '$version'")"
  if [[ "$found" == "1" ]]; then
    echo "skip $version already applied"
    return
  fi
  echo "apply $file"
  "$PGBIN/psql" -v ON_ERROR_STOP=1 -f "$ROOT/supabase/migrations/$file"
  "$PGBIN/psql" -v ON_ERROR_STOP=1 -c "insert into supabase_migrations.schema_migrations (version, name) values ('$version', '$file');"
}

apply_if_missing 20261114100000 20261114100000_listing_pms_prices.sql
apply_if_missing 20261114110000 20261114110000_pms_authoritative_quotes.sql
apply_if_missing 20261114120000 20261114120000_enquiry_quote_identity.sql

flags="$("$PGBIN/psql" -tA -c "select new_enquiry_quote_source || ',' || public_listing_price_source from website_pricing_settings where id = 1")"
if [[ "$flags" != "legacy,legacy" ]]; then
  echo "public pricing flags are not legacy: $flags" >&2
  exit 1
fi

"$PGBIN/psql" -v ON_ERROR_STOP=1 -f "$ROOT/scripts/cp-a05-4-synthetic-listings.sql" >/dev/null

PMS_SYNC_SECRET="$SECRET" PMS_SYNC_TENANT=production \
  npm run dev -- --host 127.0.0.1 --port "$WEBSITE_PORT" --strictPort >"$LOG" 2>&1 &
VITE_PID=$!

ready=0
for _ in $(seq 1 80); do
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
  sleep 0.4
done
if [[ "$ready" != "1" ]]; then
  echo "website listing-maps route did not become ready; log:" >&2
  tail -n 80 "$LOG" >&2
  exit 1
fi
echo "website_ready=$ORIGIN status=$code"

post() {
  local body="$1"
  curl -sS -D - -o /tmp/cp-a05-17-body.json \
    -X POST "$ORIGIN/api/pms/listing-maps" \
    -H "authorization: Bearer $SECRET" \
    -H 'content-type: application/json' \
    -d "$body"
}

echo '--- map + pricing upsert ---'
post "{
  \"tenant\":\"production\",
  \"active\":true,
  \"propertyId\":\"$PROPERTY_A\",
  \"hotelId\":\"$HOTEL\",
  \"categoryId\":\"$CATEGORY\",
  \"categoryName\":\"Deluxe\",
  \"sellableUnitCount\":2,
  \"capacityVerified\":true,
  \"pricing\":{
    \"currency\":\"GHS\",
    \"nightlyRate\":800,
    \"weeklyRate\":5000,
    \"monthlyRate\":18000,
    \"pricingVerified\":true,
    \"sourceUpdatedAt\":\"2026-11-14T10:00:00.000Z\"
  }
}"
echo
echo "body=$(cat /tmp/cp-a05-17-body.json)"

echo '--- retry unchanged ---'
post "{
  \"tenant\":\"production\",
  \"active\":true,
  \"propertyId\":\"$PROPERTY_A\",
  \"hotelId\":\"$HOTEL\",
  \"categoryId\":\"$CATEGORY\",
  \"categoryName\":\"Deluxe\",
  \"sellableUnitCount\":2,
  \"capacityVerified\":true,
  \"pricing\":{
    \"currency\":\"GHS\",
    \"nightlyRate\":800,
    \"weeklyRate\":5000,
    \"monthlyRate\":18000,
    \"pricingVerified\":true,
    \"sourceUpdatedAt\":\"2026-11-14T11:00:00.000Z\"
  }
}"
echo
echo "retry=$(cat /tmp/cp-a05-17-body.json)"

echo '--- rate update ---'
post "{
  \"tenant\":\"production\",
  \"active\":true,
  \"propertyId\":\"$PROPERTY_A\",
  \"hotelId\":\"$HOTEL\",
  \"categoryId\":\"$CATEGORY\",
  \"categoryName\":\"Deluxe\",
  \"sellableUnitCount\":2,
  \"capacityVerified\":true,
  \"pricing\":{
    \"currency\":\"GHS\",
    \"nightlyRate\":850,
    \"weeklyRate\":5000,
    \"monthlyRate\":18000,
    \"pricingVerified\":true,
    \"sourceUpdatedAt\":\"2026-11-14T12:00:00.000Z\"
  }
}"
echo
echo "update=$(cat /tmp/cp-a05-17-body.json)"

echo '--- demo isolation ---'
demo="$(curl -sS -o /tmp/cp-a05-17-demo.json -w '%{http_code}' -X POST "$ORIGIN/api/pms/listing-maps" \
  -H "authorization: Bearer $SECRET" -H 'content-type: application/json' \
  -d "{\"tenant\":\"demo\",\"active\":true,\"propertyId\":\"$PROPERTY_A\",\"hotelId\":\"$HOTEL\",\"categoryId\":\"$CATEGORY\",\"categoryName\":\"Deluxe\",\"sellableUnitCount\":2,\"capacityVerified\":true,\"pricing\":{\"currency\":\"GHS\",\"nightlyRate\":800,\"weeklyRate\":null,\"monthlyRate\":null,\"pricingVerified\":true,\"sourceUpdatedAt\":\"2026-11-14T13:00:00.000Z\"}}")"
echo "demo_status=$demo body=$(cat /tmp/cp-a05-17-demo.json)"

echo '--- invalid currency ---'
currency="$(curl -sS -o /tmp/cp-a05-17-currency.json -w '%{http_code}' -X POST "$ORIGIN/api/pms/listing-maps" \
  -H "authorization: Bearer $SECRET" -H 'content-type: application/json' \
  -d "{\"tenant\":\"production\",\"active\":true,\"propertyId\":\"$PROPERTY_A\",\"hotelId\":\"$HOTEL\",\"categoryId\":\"$CATEGORY\",\"categoryName\":\"Deluxe\",\"sellableUnitCount\":2,\"capacityVerified\":true,\"pricing\":{\"currency\":\"USD\",\"nightlyRate\":800,\"weeklyRate\":null,\"monthlyRate\":null,\"pricingVerified\":true,\"sourceUpdatedAt\":\"2026-11-14T13:00:00.000Z\"}}")"
echo "currency_status=$currency body=$(cat /tmp/cp-a05-17-currency.json)"

echo '--- missing listing ---'
missing="$(curl -sS -o /tmp/cp-a05-17-missing.json -w '%{http_code}' -X POST "$ORIGIN/api/pms/listing-maps" \
  -H "authorization: Bearer $SECRET" -H 'content-type: application/json' \
  -d "{\"tenant\":\"production\",\"active\":true,\"propertyId\":\"a0540000-0000-4000-8000-000000000199\",\"hotelId\":\"a0540000-0000-4000-8000-000000000198\",\"categoryId\":\"a0540000-0000-4000-8000-000000000197\",\"categoryName\":\"Deluxe\",\"sellableUnitCount\":2,\"capacityVerified\":true,\"pricing\":{\"currency\":\"GHS\",\"nightlyRate\":800,\"weeklyRate\":null,\"monthlyRate\":null,\"pricingVerified\":true,\"sourceUpdatedAt\":\"2026-11-14T13:00:00.000Z\"}}")"
echo "missing_status=$missing body=$(cat /tmp/cp-a05-17-missing.json)"

echo '--- website db ---'
"$PGBIN/psql" -P pager=off -c "
select nightly_rate, pricing_verified, currency
from listing_pms_prices
where property_id = '$PROPERTY_A';
select nightly_rate, cleaning_fee from property_pricing where property_id = '$PROPERTY_A';
select new_enquiry_quote_source, public_listing_price_source from website_pricing_settings;
select count(*) as enquiry_count from enquiries;
"

if [[ "$demo" != "403" ]]; then
  echo "demo isolation did not return 403" >&2
  exit 1
fi
if [[ "$currency" != "400" ]]; then
  echo "invalid currency did not return 400" >&2
  exit 1
fi
if [[ "$missing" != "404" ]]; then
  echo "missing listing did not return 404" >&2
  exit 1
fi
stored="$("$PGBIN/psql" -tA -c "select nightly_rate from listing_pms_prices where property_id = '$PROPERTY_A'")"
if [[ "$stored" != "850.00" && "$stored" != "850" ]]; then
  echo "verified PMS price was not stored: $stored" >&2
  exit 1
fi
catalog="$("$PGBIN/psql" -tA -c "select nightly_rate from property_pricing where property_id = '$PROPERTY_A'")"
if [[ "$catalog" != "100.00" && "$catalog" != "100" ]]; then
  echo "property_pricing was rewritten: $catalog" >&2
  exit 1
fi

echo "CP-A05.17 local pricing HTTP checks passed backup=$BACKUP"
