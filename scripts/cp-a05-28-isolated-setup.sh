#!/usr/bin/env bash
# CP-A05.28 — disposable website + PMS databases for isolated E2E.
# Does not migrate production/shared staging. Does not flip live legacy,legacy flags.
set -euo pipefail

PGBIN="/opt/homebrew/opt/postgresql@16/bin"
export PGHOST=127.0.0.1
export PGPORT=55322
export PGUSER=postgres
export PGPASSWORD=postgres

PMS_DB=a0528_pms
WEB_DB=a0528_web
PROP='08e6fe2f-70fa-4099-bd77-ece7ccf970e7'
PROP_NO_ANNUAL='9409f0f0-cc38-4127-b8a8-2af9719465d3'
PROP_ZERO='5f3fd018-5ade-4487-98cc-eee392f05055'
HOTEL='21c2cbe7-3614-4714-b4be-b100328d9e32'
HOTEL_B='a1120893-b39b-4efb-a01b-e1e41c9f5389'
CAT='95c80f4c-5b6a-49a0-ada8-788b761a8d82'
CAT_NO_ANNUAL='2aa7161e-ee82-42b4-ad93-2aab76dbe447'
CAT_ZERO='7e741a50-2323-432e-9b93-4ff63ff30a4a'
ROOM='4148637a-4911-4ffd-86a2-0dce3ec67f34'
ROOM2='3c235a23-08b0-4340-9418-eff12f25989f'
ROOM_OVERRIDE='a0e9cd98-8efb-4c45-807f-8f2195ee5e57'
JWT_SECRET='super-secret-jwt-token-with-at-least-32-characters-long'
PMS_SCHEMA='/Users/gideon/Documents/web design projects/Property Management System/scripts/cp-a05-7/disposable-schema.sql'
WEB_ROOT='/Users/gideon/Documents/web design projects/mojo hotels'
PMS_ROOT='/Users/gideon/Documents/web design projects/mojo-pms-cp-a05-26'

live="$("$PGBIN/psql" -d postgres -tA -c "select new_enquiry_quote_source||','||public_listing_price_source from public.website_pricing_settings where id=1;")"
if [[ "$live" != "legacy,legacy" ]]; then
  echo "ABORT live flags=$live (must remain legacy,legacy)" >&2
  exit 1
fi

web_sha="$(cd "$WEB_ROOT" && git rev-parse HEAD)"
pms_sha="$(cd "$PMS_ROOT" && git rev-parse HEAD)"
echo "website_sha=$web_sha"
echo "pms_sha=$pms_sha"
echo "live_flags=$live"
if [[ "$web_sha" != "$(cd "$WEB_ROOT" && git rev-parse --verify 359a52e^{commit})" ]]; then
  echo "WARN website HEAD differs from expected 359a52e" >&2
fi
if [[ "$pms_sha" != "$(cd "$PMS_ROOT" && git rev-parse --verify f522c16^{commit})" ]]; then
  echo "WARN PMS HEAD differs from expected f522c16" >&2
fi

"$PGBIN/psql" -d postgres -c "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('${PMS_DB}','${WEB_DB}') and pid <> pg_backend_pid();" >/dev/null
"$PGBIN/psql" -d postgres -c "drop database if exists ${PMS_DB};" >/dev/null
"$PGBIN/psql" -d postgres -c "drop database if exists ${WEB_DB};" >/dev/null
"$PGBIN/createdb" "$PMS_DB"
"$PGBIN/createdb" "$WEB_DB"

# --- PMS disposable ---
"$PGBIN/psql" -d "$PMS_DB" -v ON_ERROR_STOP=1 -c "create extension if not exists pgcrypto; create extension if not exists btree_gist;"
grep -v -E '^CREATE ROLE ' "$PMS_SCHEMA" | "$PGBIN/psql" -d "$PMS_DB" -v ON_ERROR_STOP=1
"$PGBIN/psql" -d "$PMS_DB" -v ON_ERROR_STOP=1 <<SQL
alter table room_categories add column if not exists default_weekly_rate numeric(10,2) not null default 0;
alter table room_categories add column if not exists default_monthly_rate numeric(10,2) not null default 0;
alter table room_categories add column if not exists default_annual_rate numeric(10,2) not null default 0;
alter table rooms add column if not exists weekly_rate numeric(10,2);
alter table rooms add column if not exists monthly_rate numeric(10,2);
alter table rooms add column if not exists annual_rate numeric(10,2);
alter table reservations add column if not exists rate_type text;
alter table reservations add column if not exists weekly_rate numeric(10,2);
alter table reservations add column if not exists monthly_rate numeric(10,2);
alter table reservations add column if not exists annual_rate numeric(10,2);
alter table reservations add column if not exists payment_status text default 'unpaid';
alter table reservations add column if not exists amount_paid numeric(10,2) default 0;
alter table reservations add column if not exists deposit_amount numeric(10,2) default 0;
alter table reservations add column if not exists website_property_id uuid;
alter table reservations add column if not exists created_by uuid;

create table if not exists audit_logs (
  id uuid primary key default gen_random_uuid(),
  hotel_id uuid,
  actor_id uuid,
  actor_name text,
  entity_type text,
  entity_id uuid,
  action text,
  summary text,
  details jsonb,
  created_at timestamptz default now()
);

grant usage on schema public to anon, authenticated, service_role, postgres;
grant all on all tables in schema public to postgres, service_role;
grant select on all tables in schema public to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated, service_role;

insert into hotels (id, name) values
  ('${HOTEL}', 'A0528 Isolated'),
  ('${HOTEL_B}', 'A0528 Other Hotel');

insert into room_categories (id, hotel_id, name, default_nightly_rate, default_weekly_rate, default_monthly_rate, default_annual_rate)
values
  ('${CAT}', '${HOTEL}', 'Garden Annual', 800, 5000, 18000, 96000),
  ('${CAT_NO_ANNUAL}', '${HOTEL}', 'Garden No Annual', 800, 5000, 18000, 0),
  ('${CAT_ZERO}', '${HOTEL}', 'Zero Nightly', 0, 0, 0, 0);

insert into rooms (id, hotel_id, number, status, category_id)
values
  ('${ROOM}', '${HOTEL}', 'G1', 'available', '${CAT}'),
  ('${ROOM2}', '${HOTEL}', 'G2', 'available', '${CAT}');

-- Historical room override must not affect category-authoritative quotes.
insert into rooms (id, hotel_id, number, status, category_id, nightly_rate, weekly_rate, monthly_rate, annual_rate)
values ('${ROOM_OVERRIDE}', '${HOTEL}', 'G-OV', 'available', '${CAT}', 999, 1111, 2222, 3333);

insert into website_listing_maps (hotel_id, room_category_id, website_property_id, website_slug, is_active)
values
  ('${HOTEL}', '${CAT}', '${PROP}', 'cp-a05-28-garden-annual', true),
  ('${HOTEL}', '${CAT_NO_ANNUAL}', '${PROP_NO_ANNUAL}', 'cp-a05-28-garden-no-annual', true),
  ('${HOTEL}', '${CAT_ZERO}', '${PROP_ZERO}', 'cp-a05-28-zero', true);
SQL

# Bring transition RPC to the website-confirm signature (includes p_room_id).
"$PGBIN/psql" -d "$PMS_DB" -v ON_ERROR_STOP=1 -f "$PMS_ROOT/supabase/migrations/20261112000001_allocate_room_on_transition.sql"
"$PGBIN/psql" -d "$PMS_DB" -v ON_ERROR_STOP=1 -f "$PMS_ROOT/supabase/migrations/20261112000002_transition_room_hotel_guard.sql"
"$PGBIN/psql" -d "$PMS_DB" -v ON_ERROR_STOP=1 -c "grant execute on function public.transition_reservation_status(uuid, uuid, text, text, uuid, text, jsonb, text, uuid, text, integer, text, uuid) to service_role, postgres;"

# --- Website disposable (clone local schema, apply annual migration only on clone) ---
"$PGBIN/psql" -d "$WEB_DB" -v ON_ERROR_STOP=1 -c "drop schema if exists public cascade; create schema public; create extension if not exists pgcrypto; create extension if not exists btree_gist;"
"$PGBIN/pg_dump" -d postgres -n public -n auth --no-owner --no-acl \
  | grep -v -E '^CREATE SCHEMA public;|^COMMENT ON SCHEMA public;' \
  | "$PGBIN/psql" -d "$WEB_DB" -v ON_ERROR_STOP=1 >/tmp/a0528-web-restore.log

# Live local dump may lag reviewed additive migrations. Apply the stay-quote
# identity migration (if missing) then the annual compatibility migration —
# only on this disposable database.
if [[ "$("$PGBIN/psql" -d "$WEB_DB" -tA -c "select exists(select 1 from information_schema.columns where table_name='enquiries' and column_name='accepted_rate_basis')")" != "t" ]]; then
  "$PGBIN/psql" -d "$WEB_DB" -v ON_ERROR_STOP=1 -f "$WEB_ROOT/supabase/migrations/20261114130000_pms_stay_quote_identity.sql"
fi
"$PGBIN/psql" -d "$WEB_DB" -v ON_ERROR_STOP=1 -f "$WEB_ROOT/supabase/migrations/20261124120000_annual_rate_compatibility.sql"

"$PGBIN/psql" -d "$WEB_DB" -v ON_ERROR_STOP=1 <<SQL
grant usage on schema public to anon, authenticated, service_role, postgres;
grant all on all tables in schema public to postgres, service_role;
grant select on all tables in schema public to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated, service_role;

-- Isolated test activation only. Live postgres remains legacy,legacy.
update public.website_pricing_settings
set new_enquiry_quote_source = 'pms', public_listing_price_source = 'pms'
where id = 1;

insert into public.properties (id, slug, title, type, status, booking_mode, city, country, bedrooms, bathrooms, max_guests)
values
  ('${PROP}', 'cp-a05-28-garden-annual', 'CP-A05.28 Garden Annual', 'Apartment', 'published', 'request', 'Accra', 'Ghana', 1, 1, 2),
  ('${PROP_NO_ANNUAL}', 'cp-a05-28-garden-no-annual', 'CP-A05.28 Garden No Annual', 'Apartment', 'published', 'request', 'Accra', 'Ghana', 1, 1, 2),
  ('${PROP_ZERO}', 'cp-a05-28-zero', 'CP-A05.28 Zero', 'Apartment', 'published', 'request', 'Accra', 'Ghana', 1, 1, 2)
on conflict (id) do nothing;

insert into public.listing_category_maps (
  property_id, pms_hotel_id, pms_category_id, category_name, unit_count,
  sellable_unit_count, capacity_verified, capacity_verified_at
) values
  ('${PROP}', '${HOTEL}', '${CAT}', 'Garden Annual', 2, 2, true, now()),
  ('${PROP_NO_ANNUAL}', '${HOTEL}', '${CAT_NO_ANNUAL}', 'Garden No Annual', 1, 1, true, now()),
  ('${PROP_ZERO}', '${HOTEL}', '${CAT_ZERO}', 'Zero', 1, 1, true, now())
on conflict (property_id) do update set
  pms_hotel_id = excluded.pms_hotel_id,
  pms_category_id = excluded.pms_category_id,
  sellable_unit_count = excluded.sellable_unit_count,
  capacity_verified = true,
  capacity_verified_at = now();

select public.upsert_listing_pms_price(
  '${PROP}'::uuid, '${HOTEL}'::uuid, '${CAT}'::uuid,
  'GHS', 800, 5000, 18000, '2026-11-14T10:00:00Z'::timestamptz, 96000
);
select public.upsert_listing_pms_price(
  '${PROP_NO_ANNUAL}'::uuid, '${HOTEL}'::uuid, '${CAT_NO_ANNUAL}'::uuid,
  'GHS', 800, 5000, 18000, '2026-11-14T10:00:00Z'::timestamptz, null
);
SQL

docker rm -f a0528-pms-rest a0528-web-rest >/dev/null 2>&1 || true
docker run -d --name a0528-pms-rest --add-host=host.docker.internal:host-gateway \
  -e PGRST_DB_URI="postgres://postgres:postgres@host.docker.internal:55322/${PMS_DB}" \
  -e PGRST_DB_SCHEMAS=public \
  -e PGRST_DB_ANON_ROLE=postgres \
  -e PGRST_JWT_SECRET="$JWT_SECRET" \
  -p 18198:3000 postgrest/postgrest:v12.2.3 >/dev/null
docker run -d --name a0528-web-rest --add-host=host.docker.internal:host-gateway \
  -e PGRST_DB_URI="postgres://postgres:postgres@host.docker.internal:55322/${WEB_DB}" \
  -e PGRST_DB_SCHEMAS=public \
  -e PGRST_DB_ANON_ROLE=postgres \
  -e PGRST_JWT_SECRET="$JWT_SECRET" \
  -p 18199:3000 postgrest/postgrest:v12.2.3 >/dev/null

# Supabase JS clients call /rest/v1/*; strip that prefix onto bare PostgREST.
pkill -f 'cp-a05-28-rest-proxy' >/dev/null 2>&1 || true
nohup node "$WEB_ROOT/scripts/cp-a05-28-rest-proxy.mjs" >/tmp/cp-a05-28-rest-proxy.log 2>&1 &
echo $! >/tmp/cp-a05-28-rest-proxy.pid
disown || true
sleep 1

echo "live_flags_after=$("$PGBIN/psql" -d postgres -tA -c "select new_enquiry_quote_source||','||public_listing_price_source from website_pricing_settings where id=1")"
echo "iso_web_flags=$("$PGBIN/psql" -d "$WEB_DB" -tA -c "select new_enquiry_quote_source||','||public_listing_price_source from website_pricing_settings")"
echo "iso_web_annual_col=$("$PGBIN/psql" -d "$WEB_DB" -tA -c "select exists(select 1 from information_schema.columns where table_name='listing_pms_prices' and column_name='annual_rate')")"
echo "iso_pms_annual=$("$PGBIN/psql" -d "$PMS_DB" -tA -c "select default_annual_rate from room_categories where id='${CAT}'")"
echo "pms_rest=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18198/room_categories)"
echo "web_rest=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18199/website_pricing_settings)"
echo "pms_proxy=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18208/rest/v1/room_categories)"
echo "ready"
