#!/usr/bin/env bash
# CP-A05.31A — start disposable DB-backed local website + PMS for Playwright.
# Zero cost. No hosted resources. Does not flip live production/shared flags.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PMS_ROOT="/Users/gideon/Documents/web design projects/mojo-pms-cp-a05-26"
PGBIN="/opt/homebrew/opt/postgresql@16/bin"
export PGHOST=127.0.0.1 PGPORT=55322 PGUSER=postgres PGPASSWORD=postgres

JWT_SECRET='super-secret-jwt-token-with-at-least-32-characters-long'
ADMIN_ID='00000000-0000-0000-0000-0000000000aa'
GUEST_ID='00000000-0000-0000-0000-0000000000bb'
SYNC_SECRET='cp-a05-28-isolated-sync-secret'
WEB_PORT=18182
PMS_PORT=18300
WEB_GW=18210
PMS_GW=18211

mint_jwt() {
  local role="$1"
  node -e "
    const {createHmac}=require('crypto');
    const b=(v)=>Buffer.from(v).toString('base64url');
    const h=b(JSON.stringify({alg:'HS256',typ:'JWT'}));
    const p=b(JSON.stringify({role:'$role',iss:'supabase',iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+86400}));
    const d=h+'.'+p;
    process.stdout.write(d+'.'+createHmac('sha256','$JWT_SECRET').update(d).digest('base64url'));
  "
}

ANON_KEY="$(mint_jwt anon)"
SERVICE_KEY="$(mint_jwt service_role)"

live="$("$PGBIN/psql" -d postgres -tA -c "select new_enquiry_quote_source||','||public_listing_price_source from public.website_pricing_settings where id=1;")"
if [[ "$live" != "legacy,legacy" ]]; then
  echo "ABORT live flags=$live" >&2
  exit 1
fi

if [[ "$("$PGBIN/psql" -d postgres -tA -c "select count(*) from pg_database where datname in ('a0528_web','a0528_pms')")" != "2" ]]; then
  bash "$ROOT/scripts/cp-a05-28-isolated-setup.sh"
fi

if ! curl -sf "http://127.0.0.1:18199/website_pricing_settings" >/dev/null; then
  bash "$ROOT/scripts/cp-a05-28-isolated-setup.sh"
fi

AUTH_UPSTREAM=""
if curl -sf "http://127.0.0.1:55321/auth/v1/health" >/dev/null 2>&1; then
  AUTH_UPSTREAM="http://127.0.0.1:55321"
  # Seed disposable users into real local GoTrue (zero-cost; already running).
  ensure_gotrue_user() {
    local id="$1" email="$2" password="$3"
    curl -s -X POST "http://127.0.0.1:55321/auth/v1/admin/users" \
      -H "apikey: ${SERVICE_KEY}" -H "Authorization: Bearer ${SERVICE_KEY}" \
      -H "Content-Type: application/json" \
      -d "{\"id\":\"${id}\",\"email\":\"${email}\",\"password\":\"${password}\",\"email_confirm\":true}" \
      >/tmp/cp-a05-31a-gotrue-user.json || true
    curl -s -X PUT "http://127.0.0.1:55321/auth/v1/admin/users/${id}" \
      -H "apikey: ${SERVICE_KEY}" -H "Authorization: Bearer ${SERVICE_KEY}" \
      -H "Content-Type: application/json" \
      -d "{\"password\":\"${password}\",\"email_confirm\":true}" >/dev/null || true
  }
  ensure_gotrue_user "$ADMIN_ID" "cpa0531a-admin@example.test" "local-only-admin-pass"
  ensure_gotrue_user "$GUEST_ID" "cpa0531a-guest@example.test" "local-only-guest-pass"

  # Local GoTrue signs ES256; disposable PostgREST previously only verified HS256.
  # Restart a0528 REST with a JWKS that accepts both (no hosted spend).
  node -e "
    const secret='${JWT_SECRET}';
    const k=Buffer.from(secret,'utf8').toString('base64url');
    const jwks={keys:[
      {kty:'oct',kid:'hs256-local',use:'sig',alg:'HS256',k},
      {kty:'EC',kid:'b81269f1-21d8-4f2e-b719-c2240a840d90',use:'sig',alg:'ES256',crv:'P-256',
       x:'M5Sjqn5zwC9Kl1zVfUUGvv9boQjCGd45G8sdopBExB4',
       y:'P6IXMvA2WYXSHSOMTBH2jsw_9rrzGy89FjPf6oOsIxQ'}
    ]};
    require('fs').writeFileSync('/tmp/cp-a05-31a-jwks.json', JSON.stringify(jwks));
  "
  JWKS="$(cat /tmp/cp-a05-31a-jwks.json)"
  for pair in "a0528-web-rest:a0528_web:18199" "a0528-pms-rest:a0528_pms:18198"; do
    name="${pair%%:*}"; rest="${pair#*:}"; db="${rest%%:*}"; port="${rest##*:}"
    cat >"/tmp/${name}.env" <<EOF
PGRST_DB_URI=postgres://postgres:postgres@host.docker.internal:55322/${db}
PGRST_DB_SCHEMAS=public
PGRST_DB_ANON_ROLE=postgres
PGRST_JWT_SECRET=${JWKS}
EOF
    docker rm -f "$name" >/dev/null 2>&1 || true
    docker run -d --name "$name" --add-host=host.docker.internal:host-gateway \
      --env-file "/tmp/${name}.env" -p "${port}:3000" postgrest/postgrest:v12.2.3 >/dev/null
  done
  sleep 1
  echo "auth_upstream=$AUTH_UPSTREAM (PostgREST JWKS HS256+ES256)"
else
  echo "auth_upstream=mock (local GoTrue http://127.0.0.1:55321 unavailable)"
fi

"$PGBIN/psql" -d a0528_web -v ON_ERROR_STOP=1 <<SQL
insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at)
values
  ('${ADMIN_ID}', 'authenticated', 'authenticated', 'cpa0531a-admin@example.test', 'x', now()),
  ('${GUEST_ID}', 'authenticated', 'authenticated', 'cpa0531a-guest@example.test', 'x', now())
on conflict (id) do nothing;
insert into public.profiles (id, full_name, role)
values
  ('${ADMIN_ID}', 'CP-A05.31A Admin', 'admin'),
  ('${GUEST_ID}', 'CP-A05.31A Guest', 'guest')
on conflict (id) do update set role = excluded.role, full_name = excluded.full_name;
grant usage on schema public to authenticated, anon;
grant select on public.profiles to authenticated, anon;
update public.website_pricing_settings
set new_enquiry_quote_source = 'pms', public_listing_price_source = 'pms'
where id = 1;
SQL

pkill -f 'cp-a05-31a-supabase-gateway' >/dev/null 2>&1 || true
pkill -f "vite --host 127.0.0.1 --port ${WEB_PORT}" >/dev/null 2>&1 || true
pkill -f "next dev --webpack -p ${PMS_PORT}" >/dev/null 2>&1 || true
sleep 1

CP_A05_31A_GATEWAY_PORT=$WEB_GW CP_A05_31A_POSTGREST=http://127.0.0.1:18199 \
  CP_A05_31A_AUTH_UPSTREAM="$AUTH_UPSTREAM" \
  node "$ROOT/scripts/cp-a05-31a-supabase-gateway.mjs" >/tmp/cp-a05-31a-web-gw.log 2>&1 &
echo $! >/tmp/cp-a05-31a-web-gw.pid

CP_A05_31A_GATEWAY_PORT=$PMS_GW CP_A05_31A_POSTGREST=http://127.0.0.1:18198 \
  CP_A05_31A_AUTH_UPSTREAM="$AUTH_UPSTREAM" \
  node "$ROOT/scripts/cp-a05-31a-supabase-gateway.mjs" >/tmp/cp-a05-31a-pms-gw.log 2>&1 &
echo $! >/tmp/cp-a05-31a-pms-gw.pid

(
  cd "$PMS_ROOT"
  export NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:${PMS_GW}"
  export NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY"
  export SUPABASE_SERVICE_ROLE_KEY="$SERVICE_KEY"
  export NEXT_PUBLIC_APP_URL="http://127.0.0.1:${PMS_PORT}"
  export WEBSITE_APP_URL="http://127.0.0.1:${WEB_PORT}"
  export WEBSITE_SYNC_SECRET="$SYNC_SECRET"
  export MFA_OTP_SECRET='cp-a05-31a-mfa-otp-secret-local'
  export GUEST_SESSION_SECRET='cp-a05-31a-guest-session-secret-local'
  export CRON_SECRET='cp-a05-31a-cron-secret-local'
  export PAYMENTS_ENABLED=false
  unset PAYSTACK_SECRET_KEY RESEND_API_KEY RESEND_FROM ARKESEL_API_KEY TERMII_API_KEY TWILIO_AUTH_TOKEN HUBTEL_CLIENT_SECRET
  unset DEMO_MODE NEXT_PUBLIC_DEMO_MODE
  exec npx next dev --webpack -p "$PMS_PORT" -H 127.0.0.1
) >/tmp/cp-a05-31a-pms-dev.log 2>&1 &
echo $! >/tmp/cp-a05-31a-pms-dev.pid

(
  cd "$ROOT"
  export VITE_SUPABASE_URL="http://127.0.0.1:${WEB_GW}"
  export VITE_SUPABASE_ANON_KEY="$ANON_KEY"
  export VITE_APP_URL="http://127.0.0.1:${WEB_PORT}"
  export VITE_APP_ENV=local
  export SUPABASE_SERVICE_ROLE_KEY="$SERVICE_KEY"
  export PMS_URL="http://127.0.0.1:${PMS_PORT}"
  export PMS_SYNC_SECRET="$SYNC_SECRET"
  export PAYSTACK_ENABLED=false
  unset PAYSTACK_SECRET_KEY PAYSTACK_WEBHOOK_SECRET RESEND_API_KEY
  exec npx vite --host 127.0.0.1 --port "$WEB_PORT"
) >/tmp/cp-a05-31a-web-dev.log 2>&1 &
echo $! >/tmp/cp-a05-31a-web-dev.pid

echo "Waiting for apps..."
for i in $(seq 1 90); do
  web_ok=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${WEB_PORT}/" || true)
  pms_ok=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PMS_PORT}/api/health" || true)
  if [[ "$web_ok" =~ ^(200|304)$ ]] && [[ "$pms_ok" =~ ^(200|204)$ ]]; then
    break
  fi
  sleep 1
done

echo "live_flags=$live"
echo "iso_web_flags=$("$PGBIN/psql" -d a0528_web -tA -c "select new_enquiry_quote_source||','||public_listing_price_source from website_pricing_settings where id=1")"
echo "web_url=http://127.0.0.1:${WEB_PORT}"
echo "pms_url=http://127.0.0.1:${PMS_PORT}"
echo "web_http=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${WEB_PORT}/")"
echo "pms_http=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PMS_PORT}/api/health")"
echo "ready"

# Hold children alive until this script is killed (used by cp-a05-31a-run.sh).
if [[ "${CP_A05_31A_HOLD:-0}" == "1" ]]; then
  wait
fi
