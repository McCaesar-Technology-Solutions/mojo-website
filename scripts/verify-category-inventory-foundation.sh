#!/usr/bin/env bash
# Apply filename-order migrations, then category foundation SQL, on throwaway Postgres.
# Does not use hosted Supabase and does not change local mojo-hotels data.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="/opt/homebrew/opt/postgresql@16/bin"
PORT="${CATEGORY_FOUNDATION_PORT:-54333}"
DATA="$(mktemp -d "${TMPDIR:-/tmp}/mojo-cat-found-pg.XXXXXX")"
LOG="$DATA/postgres.log"
export PGHOST=127.0.0.1
export PGPORT="$PORT"
export PGUSER="${USER}"
export PGDATABASE=category_foundation

if [[ ! -x "$PGBIN/initdb" ]]; then
  echo "PostgreSQL 16 client is required at $PGBIN" >&2
  exit 1
fi

cleanup() {
  "$PGBIN/pg_ctl" -D "$DATA" -m fast stop >/dev/null 2>&1 || true
  rm -rf "$DATA"
}
trap cleanup EXIT

"$PGBIN/initdb" -D "$DATA" --username="$PGUSER" --auth=trust >/dev/null
"$PGBIN/pg_ctl" -D "$DATA" -l "$LOG" -o "-p $PORT -k $DATA" start >/dev/null
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if "$PGBIN/pg_isready" -h 127.0.0.1 -p "$PORT" >/dev/null 2>&1; then
    break
  fi
  sleep 0.2
done
"$PGBIN/createdb" -h 127.0.0.1 -p "$PORT" category_foundation

PSQL=("$PGBIN/psql" -h 127.0.0.1 -p "$PORT" -d category_foundation -v ON_ERROR_STOP=1 -P pager=off)

"${PSQL[@]}" <<'SQL'
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'postgres') then
    create role postgres superuser nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin nosuperuser;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin nosuperuser;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin nosuperuser;
  end if;
end
$$;
alter default privileges in schema public grant execute on functions to anon;
alter default privileges in schema public grant execute on functions to authenticated;
alter default privileges in schema public grant execute on functions to service_role;
create schema if not exists auth;
create schema if not exists storage;
create table auth.users (
  id uuid primary key,
  email text,
  raw_user_meta_data jsonb
);
create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text
);
create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;
SQL

MIGRATION_DIR="$ROOT/supabase/migrations"
MIGRATION_FILES=()
while IFS= read -r f; do
  MIGRATION_FILES+=("$f")
done < <(find "$MIGRATION_DIR" -maxdepth 1 -name '*.sql' | LC_ALL=C sort)

applied=0
for f in "${MIGRATION_FILES[@]}"; do
  echo "apply $(basename "$f")"
  "${PSQL[@]}" -f "$f" >/dev/null
  applied=$((applied + 1))
done
echo "applied $applied migration files"

gist="$("${PSQL[@]}" -tA -c "select pg_get_constraintdef(oid) from pg_constraint where conname = 'availability_blocks_no_overlap'")"
if [[ "$gist" != "EXCLUDE USING gist (property_id WITH =, daterange(start_date, end_date, '[)'::text) WITH &&)" ]]; then
  echo "availability exclusion changed: $gist" >&2
  exit 1
fi

"${PSQL[@]}" -f "$ROOT/supabase/tests/category_inventory_foundation.sql"
"${PSQL[@]}" -f "$ROOT/supabase/tests/listing_category_map_sync.sql"
"${PSQL[@]}" -f "$ROOT/supabase/tests/pms_authoritative_quotes.sql"
echo "category inventory foundation passed on 127.0.0.1:${PORT}"
