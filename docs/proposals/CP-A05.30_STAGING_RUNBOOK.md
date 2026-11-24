# CP-A05.30 — Staging operator runbook

Companion to [CP-A05.30_STAGING_PREFLIGHT.md](./CP-A05.30_STAGING_PREFLIGHT.md).  
**Do not execute** until Gates G0/G1 are explicitly approved.

Pins: Website app `afd8c32` · PMS app `f4db80c`

---

## Pre-deployment prerequisites

- [ ] Owner approved Gate **G0** (provisioning) and named budget option (A free / B paid)
- [ ] Staging Supabase projects created (website-stg, pms-stg); refs recorded offline
- [ ] Staging Vercel projects created; Production branch **not** wired to Mojo `main` until intended
- [ ] Vault holds staging-only secrets (sync, service roles, MFA/cron/session)
- [ ] Confirmed production project refs and secrets are **not** copied into staging
- [ ] Engineers have local tips matching pins (`git rev-parse HEAD`)
- [ ] Unrelated local dirty files preserved / not committed by mistake

---

## Secret and environment checklist

### Website staging Vercel

| Variable | Required | Value rule |
|----------|----------|------------|
| `VITE_SUPABASE_URL` | yes | staging website project |
| `VITE_SUPABASE_ANON_KEY` | yes | staging anon |
| `VITE_APP_URL` | yes | staging website URL |
| `VITE_APP_ENV` | yes | `staging` |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | staging service role |
| `PMS_URL` | yes | staging PMS origin |
| `PMS_SYNC_SECRET` | yes | staging shared secret ≥16 |
| `PAYSTACK_ENABLED` | yes | `false` |
| `PAYSTACK_SECRET_KEY` | no | **omit** |
| `PAYSTACK_WEBHOOK_SECRET` | no | **omit** |
| `RESEND_API_KEY` | no | **omit** |
| `VITE_WHATSAPP_NUMBER` | optional | omit or test-only |

### PMS staging Vercel

| Variable | Required | Value rule |
|----------|----------|------------|
| `NEXT_PUBLIC_SUPABASE_URL` | yes | staging PMS project |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | staging anon |
| `NEXT_PUBLIC_APP_URL` | yes | staging PMS URL |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | staging service role |
| `WEBSITE_APP_URL` | yes | staging website URL |
| `WEBSITE_SYNC_SECRET` | yes | **same** as website `PMS_SYNC_SECRET` |
| `MFA_OTP_SECRET` | yes | staging random |
| `GUEST_SESSION_SECRET` | yes | staging random |
| `CRON_SECRET` | yes | staging random; prefer disable website-occupancy cron side effects |
| `PAYMENTS_ENABLED` | yes | `false` |
| `PAYSTACK_SECRET_KEY` | no | **omit** |
| `RESEND_API_KEY` | no | **omit** |
| SMS/WhatsApp provider keys | no | **omit** |
| `DEMO_MODE` / `NEXT_PUBLIC_DEMO_MODE` | no | **omit** |

**Production-protection verification:** before first traffic, print **only hosts/refs** (not secrets) from each deployed env and confirm they match staging.

---

## Database migration order

### PMS staging

1. `npm run check:migrations` on pin `f4db80c`
2. Apply `supabase/migrations/001_…` through `100_annual_rates.sql` in order
3. Apply `20261022000000_website_listing_map_category.sql`
4. Apply `20261112000000_website_enquiry_unallocated.sql`
5. Apply `20261112000001_allocate_room_on_transition.sql`
6. Apply `20261112000002_transition_room_hotel_guard.sql`
7. Seed test hotel, category (with annual rate), rooms — fictional only

### Website staging

1. Apply launch foundation + CP-A02 occupancy set (see LAUNCH_CHECKLIST / CP-A02 docs)
2. Apply `20261111120000` → `20261114130000` in filename order
3. Apply `20261124120000_annual_rate_compatibility.sql`
4. Confirm `website_pricing_settings` = `legacy,legacy`
5. Seed published listing(s); create admin via signup + `update profiles set role='admin'`

**Forbidden:** `supabase db push` aimed at production; linking staging CLI to production project ref.

---

## Deployment order

1. Migrate PMS DB  
2. Deploy PMS app (`f4db80c`) → staging Vercel  
3. Verify PMS `/api/health`, `/api/ready`, `/login`  
4. Verify `POST /api/website/quotes` with staging bearer; reject bad bearer  
5. Migrate website DB  
6. Deploy website app (`afd8c32`) → staging Vercel  
7. Map listing ↔ category; sync verified list prices  
8. Legacy smoke (flags still legacy)  
9. Dual-gate flip to `pms,pms` on **staging only**  
10. Full Request-to-Book acceptance  
11. Keep or rollback flags per results  

---

## Automated test commands (local / against staging URLs when live)

```bash
# Local disposable regression (existing)
# PMS
cd "$PMS_ROOT" && WEBSITE_SYNC_SECRET='…staging-or-local…' \
  npx tsx --tsconfig tsconfig.json scripts/cp-a05-28-isolated-e2e.ts

# Website (requires PMS artifact)
CP_A05_28_PMS_ARTIFACT=/tmp/cp-a05-28-pms-artifact.json \
  npx tsx --tsconfig "$PMS_ROOT/tsconfig.json" scripts/cp-a05-28-website-e2e.ts

# Approval lifecycle + browser fixture
bash scripts/cp-a05-29-run.sh

# Website quality
npm run typecheck && npm run build
```

When staging URLs exist, add Playwright against those hosts (suite not yet in repo).

---

## Manual acceptance checks

- [ ] Listing loads; no demo catalog fallback  
- [ ] Non-annual stay quotes without forcing annual  
- [ ] Exact one-year stay offers Annual only if rate published  
- [ ] Explicit annual amount equals PMS category annual (no proration)  
- [ ] Enquiry appears in website admin and PMS as inquiry/confirmed path  
- [ ] `approve_enquiry` creates booking; totals match accepted stay total  
- [ ] PMS reservation id stable; status confirmed; amount equal  
- [ ] Invalid annual dates / missing annual / stale quote show safe errors  
- [ ] No emails/SMS/WhatsApp delivered  
- [ ] No Paystack calls  
- [ ] View-source / network: no service-role or sync secret  

---

## Monitoring and logs

| Surface | Where |
|---------|--------|
| Website build/runtime | Staging Vercel project → Deployments / Logs |
| PMS build/runtime | Staging Vercel project → Deployments / Logs |
| PMS health | `GET {PMS}/api/health`, `GET {PMS}/api/ready` |
| DB | Staging Supabase → Logs / Table Editor (fixture tenants only) |
| Sentry | Only if staging DSNs configured (separate project) |

---

## Feature-flag activation (staging only)

```sql
-- BEFORE: confirm project is staging
select new_enquiry_quote_source, public_listing_price_source
from website_pricing_settings where id = 1;

begin;
update website_pricing_settings
set new_enquiry_quote_source = 'pms',
    public_listing_price_source = 'pms'
where id = 1;
commit;

select new_enquiry_quote_source, public_listing_price_source
from website_pricing_settings where id = 1;
```

---

## Rollback procedure

```sql
begin;
update website_pricing_settings
set new_enquiry_quote_source = 'legacy',
    public_listing_price_source = 'legacy'
where id = 1;
commit;
```

Then: redeploy previous staging deployment if app regression; revoke staging secrets if leak suspected; **do not** “fix” production.

---

## Stop conditions

Stop immediately if any of:

1. Staging env resolves a **production** Supabase host  
2. Any mutation appears in production enquiries/bookings/reservations  
3. Paystack or notification provider credentials are present on staging  
4. Accepted accommodation amount ≠ PMS reservation total  
5. Annual auto-selected from dates alone  
6. Client bundle or HTML contains secrets  
7. RLS disabled on user-facing tables  

---

## Gate summary

| Gate | Owner decision | Outcome |
|------|----------------|---------|
| **G0 Provisioning** | Approve free/paid staging resources | Create projects + secrets only |
| **G1 Staging activation** | Approve flag flip + acceptance window | Run sequence §Deployment order |
| **G2 Production** | Future checkpoint only | Merge/push/migrate prod — **out of scope** for CP-A05.30 |
