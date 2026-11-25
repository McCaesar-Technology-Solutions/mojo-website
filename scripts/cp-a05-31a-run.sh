#!/usr/bin/env bash
# CP-A05.31A — hold local stack open and run real-app Playwright.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

cleanup() {
  if [[ -n "${STACK_PID:-}" ]]; then
    kill "$STACK_PID" >/dev/null 2>&1 || true
    wait "$STACK_PID" 2>/dev/null || true
  fi
  pkill -f 'cp-a05-31a-supabase-gateway' >/dev/null 2>&1 || true
  pkill -f 'vite --host 127.0.0.1 --port 18182' >/dev/null 2>&1 || true
  pkill -f 'next dev --webpack -p 18300' >/dev/null 2>&1 || true
}
trap cleanup EXIT

CP_A05_31A_HOLD=1 bash "$ROOT/scripts/cp-a05-31a-local-stack.sh" >/tmp/cp-a05-31a-stack-run.log 2>&1 &
STACK_PID=$!

for i in $(seq 1 90); do
  if grep -q '^ready$' /tmp/cp-a05-31a-stack-run.log 2>/dev/null; then
    break
  fi
  if ! kill -0 "$STACK_PID" 2>/dev/null; then
    echo "Stack exited early:" >&2
    tail -40 /tmp/cp-a05-31a-stack-run.log >&2 || true
    exit 1
  fi
  sleep 1
done

w=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18182/ || true)
p=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18300/api/health || true)
echo "health web=$w pms=$p"
if [[ "$w" != "200" || "$p" != "200" ]]; then
  echo "Apps not healthy" >&2
  tail -40 /tmp/cp-a05-31a-web-dev.log >&2 || true
  tail -40 /tmp/cp-a05-31a-pms-dev.log >&2 || true
  exit 1
fi

# Warm cold Next.js routes so Playwright is not burned by first-compile latency.
curl -s -o /dev/null --max-time 120 "http://127.0.0.1:18300/login" || true
curl -s -o /dev/null --max-time 120 -X POST "http://127.0.0.1:18300/api/website/quotes" \
  -H "authorization: Bearer cp-a05-28-isolated-sync-secret" \
  -H "content-type: application/json" \
  -d '{"propertyId":"08e6fe2f-70fa-4099-bd77-ece7ccf970e7","checkIn":"2028-06-01","checkOut":"2028-06-04","rateType":"annual"}' || true
curl -s -o /dev/null --max-time 120 -X POST "http://127.0.0.1:18300/api/website/enquiries" \
  -H "authorization: Bearer cp-a05-28-isolated-sync-secret" \
  -H "content-type: application/json" \
  -d '{}' || true
# Compile confirm handler (empty body is enough to load the route module).
curl -s -o /dev/null --max-time 180 -X POST "http://127.0.0.1:18300/api/website/enquiries/confirm" \
  -H "authorization: Bearer cp-a05-28-isolated-sync-secret" \
  -H "content-type: application/json" \
  -d '{}' || true
echo "warmed"

cd "$ROOT/e2e/cp-a05-31a"
if [[ ! -d node_modules/@playwright/test ]]; then
  npm install --no-fund --no-audit
  npx playwright install chromium
fi

export CP_A05_31A_WEB_URL=http://127.0.0.1:18182
export CP_A05_31A_PMS_URL=http://127.0.0.1:18300
set +e
npx playwright test -c playwright.config.ts "$@"
code=$?
set -e
echo "CP-A05.31A Playwright exit=$code"
exit "$code"
