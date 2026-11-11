#!/usr/bin/env bash
# Apply every file in supabase/migrations, in filename order, to a throwaway
# local Postgres cluster. Does not use hosted Supabase.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="/opt/homebrew/opt/postgresql@16/bin"
PORT="${MIGRATION_TEST_PORT:-54330}"
DATA="$(mktemp -d "${TMPDIR:-/tmp}/mojo-mig-pg.XXXXXX")"
LOG="$DATA/postgres.log"
export PGHOST=127.0.0.1
export PGPORT="$PORT"
export PGUSER="${USER}"
export PGDATABASE=migration_sequence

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
"$PGBIN/createdb" -h 127.0.0.1 -p "$PORT" migration_sequence

PSQL=("$PGBIN/psql" -h 127.0.0.1 -p "$PORT" -d migration_sequence -v ON_ERROR_STOP=1 -P pager=off)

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
-- Match Supabase API default grants so CREATE FUNCTION fingerprints include
-- anon/authenticated/service_role EXECUTE until a migration revokes them.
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
if [[ "${#MIGRATION_FILES[@]}" -eq 0 ]]; then
  echo "no migration files in $MIGRATION_DIR" >&2
  exit 1
fi

EXPECTED_MIGRATION_COUNT=0
PREV_VERSION=""
VERSIONS=""
for f in "${MIGRATION_FILES[@]}"; do
  base="$(basename "$f")"
  if [[ ! "$base" =~ ^([0-9]{14})_ ]]; then
    echo "migration filename must start with a 14-digit timestamp: $base" >&2
    exit 1
  fi
  ver="${BASH_REMATCH[1]}"
  if printf '%s\n' "$VERSIONS" | grep -qx "$ver"; then
    echo "duplicate migration timestamp $ver ($base)" >&2
    exit 1
  fi
  VERSIONS="${VERSIONS}${ver}"$'\n'
  if [[ -n "$PREV_VERSION" && "$ver" < "$PREV_VERSION" ]]; then
    echo "migrations are not in timestamp order: $PREV_VERSION then $ver" >&2
    exit 1
  fi
  PREV_VERSION="$ver"
  EXPECTED_MIGRATION_COUNT=$((EXPECTED_MIGRATION_COUNT + 1))
done

applied=0
for f in "${MIGRATION_FILES[@]}"; do
  echo "apply $(basename "$f")"
  "${PSQL[@]}" -f "$f" >/dev/null
  applied=$((applied + 1))
done

if [[ "$applied" -ne "$EXPECTED_MIGRATION_COUNT" ]]; then
  echo "expected $EXPECTED_MIGRATION_COUNT migrations from inventory, applied $applied" >&2
  exit 1
fi

"${PSQL[@]}" -f "$ROOT/scripts/verify-migration-sequence.sql"

if [[ -n "${MOJO_SCHEMA_COMPARE_PORT:-}" ]]; then
  echo "comparing public schema fingerprints to 127.0.0.1:${MOJO_SCHEMA_COMPARE_PORT}"
  fingerprint_sql="$(cat <<'SQL'
select 'fn:' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')=' || md5(pg_get_functiondef(p.oid))
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'approve_enquiry', 'replace_pms_occupancy', 'admin_update_booking',
    'property_is_available', 'lock_property_inventory', 'dates_overlap',
    'admin_ops_metrics', 'set_property_cover', 'reorder_property_media',
    'replace_property_amenities', 'audit_property_pricing',
    'availability_blocks_serialize'
  )
union all
select 'con:' || c.conname || '=' || md5(pg_get_constraintdef(c.oid))
from pg_constraint c
join pg_class r on r.oid = c.conrelid
join pg_namespace n on n.oid = r.relnamespace
where n.nspname = 'public'
  and c.conname in ('availability_blocks_no_overlap')
union all
select 'tg:' || t.tgname || '@' || rel.relname || '=' || t.tgenabled::text
from pg_trigger t
join pg_class rel on rel.oid = t.tgrelid
join pg_namespace n on n.oid = rel.relnamespace
where n.nspname = 'public' and not t.tgisinternal
  and rel.relname in ('availability_blocks', 'property_pricing', 'property_media', 'enquiries', 'bookings')
union all
select 'rls:' || c.relname || '=' || c.relrowsecurity::text
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
  and c.relname in ('availability_blocks', 'bookings', 'enquiries', 'properties', 'profiles', 'audit_logs')
union all
select 'grant:' || routine_name || ':' || grantee || '=' || privilege_type
from information_schema.routine_privileges
where routine_schema = 'public'
  and routine_name in ('approve_enquiry', 'replace_pms_occupancy', 'lock_property_inventory', 'admin_ops_metrics')
  and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
order by 1;
SQL
)"
  fresh="$("${PSQL[@]}" -tAc "$fingerprint_sql" | sed '/^$/d')"
  live_pw="${MOJO_SCHEMA_COMPARE_PASSWORD:-}"
  live="$(PGPASSWORD="$live_pw" psql -h 127.0.0.1 -p "$MOJO_SCHEMA_COMPARE_PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -tAc "$fingerprint_sql" | sed '/^$/d')"
  if [[ "$fresh" != "$live" ]]; then
    echo "schema fingerprint mismatch versus live 127.0.0.1:${MOJO_SCHEMA_COMPARE_PORT}" >&2
    echo "--- only in disposable ---" >&2
    comm -23 <(printf '%s\n' "$fresh") <(printf '%s\n' "$live") >&2
    echo "--- only in live ---" >&2
    comm -13 <(printf '%s\n' "$fresh") <(printf '%s\n' "$live") >&2
    exit 1
  fi
  echo "schema fingerprints match live 127.0.0.1:${MOJO_SCHEMA_COMPARE_PORT}"
fi

echo "migration sequence passed ($applied files)"
