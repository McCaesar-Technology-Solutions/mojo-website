# CP-A05.30 — Dedicated staging preflight and release preparation

Documentation index (architecture, security, contracts, migrations): [`../README.md`](../README.md).

**Status:** Preflight only. No hosted resources provisioned. No deploys, pushes, merges, or migrations applied.

**Date:** 2026-11-24  
**Scope:** Mojo Apartments Website ↔ PMS Request-to-Book integration (CP-A05.25–29)

---

## 1. Exact verified release SHAs

Confirm with `git rev-parse HEAD` before any future staging action. Verified on this machine:

| Repo | Branch | Tip SHA (full) | Short | Role |
|------|--------|----------------|-------|------|
| Website (`mojo-website`) | `feat/cp-a05-27-website-pms-contract` / `docs/cp-a05-30-staging-preflight` | `afd8c327e6d466a54f3b22a91e25eab5cc2e781f` (+ this docs commit) | `afd8c32` | Proposed website staging app tip before docs |
| PMS (`mcs-pms`) | `feat/cp-a05-26-website-pricing-reconcile` | `f4db80c6ce9612a1efd69595e6f5d90c3c1da2b4` | `f4db80c` | Proposed PMS staging app tip |

### Checkpoint anchors (ancestors of tips)

| Checkpoint | Website | PMS |
|------------|---------|-----|
| CP-A05.28 E2E | `e7f7ead` | `6af7631` |
| Annual explicit UX / policy | `0086834` + `cd0e6da` | `f4db80c` |
| Approval lifecycle | `0d57413` | (harness on website; uses PMS tip) |
| Browser fixture smoke | `16d48d5` | — |
| Staging readiness draft | `afd8c32` | — |

**Proposed staging pins (pre-docs):** Website `afd8c32`, PMS `f4db80c`.  
After this preflight commit lands on `docs/cp-a05-30-staging-preflight`, prefer that tip for documentation; application code pin remains `afd8c32` / `f4db80c` unless later integration commits appear.

---

## 2. Current repository and deployment state

### Website

| Item | State |
|------|--------|
| Remote | `origin` → `McCaesar-Technology-Solutions/mojo-website` |
| Feature branch upstream | **None** (never pushed) |
| vs `origin/main` | **25 commits ahead**, **2 behind** |
| Missing from feat (on main) | `bd3e079` (occupancy merge), `cf35d31` (guest stay desk polish) |
| `origin/main` tip | `cf35d31` |
| Production deploy trigger | CI on `push` to `main`/`master`; Vercel production expected from `main` ([docs/VERCEL.md](../VERCEL.md)) |
| Local dirty (preserve) | `docs/LAUNCH_CHECKLIST.md`, `supabase/config.toml`, `vite.config.ts`; untracked: `docs/CP-A02_INVENTORY.md`, `docs/SHARED_DB_IDENTITY_PLAN.md`, older harness scripts, `supabase/.branches/`, `.temp/`, `design/` |

### PMS

| Item | State |
|------|--------|
| Remote | `origin` → `McCaesar-Technology-Solutions/mcs-pms` |
| Feature branch | Tracks `origin/main`, **ahead 9**, not merged |
| vs `origin/main` | Tip of remote main: `97ea21f` (includes annual-rate production lineage) |
| Production deploy trigger | Vercel production from **`main`**; post-deploy smoke via `.github/workflows/smoke-prod.yml` after CI on `main` |
| Named prod project | `mcs-pms` → `https://mcs-pms.vercel.app` ([scripts/deploy-vercel-prod.sh](file:///Users/gideon/Documents/web%20design%20projects/mojo-pms-cp-a05-26/scripts/deploy-vercel-prod.sh)) |
| Demo project | Separate Roomtral / `DEMO_MODE` — **do not reuse** for Mojo staging |
| Local dirty (preserve) | `next-env.d.ts` only |

### Local verification already completed (CP-A05.29)

- PMS isolated E2E 42/42  
- Website isolated E2E 24/24  
- Approval lifecycle 26/26  
- Browser fixture smoke 12/12  
- Website typecheck + production build passed  
- Live/local hosted pricing flags observed: `legacy,legacy`  
- Live hosted website DB: `listing_pms_prices` exists; **`annual_rate` column absent** (migration not applied hosted)

---

## 3. Existing infrastructure inventory

### Applications (from repo docs; no dashboard API called this checkpoint)

| App | Platform | Known identity | Production branch |
|-----|----------|----------------|-------------------|
| Website | Vercel (TanStack Start / Nitro) | Per [docs/VERCEL.md](../VERCEL.md) | `main` |
| PMS | Vercel (Next.js) | Project name `mcs-pms` | `main` |
| PMS demo | Vercel + `vercel.demo.json` | Roomtral / DEMO_MODE | separate |

### Databases

| DB | Notes |
|----|--------|
| Website hosted Supabase | Production guest/listing data; CP-A02 inventory already applied; annual migration **not** applied |
| PMS hosted Supabase | Production reservations/inventory; annual rates migration `100_annual_rates.sql` in lineage on main |
| Local disposable | `a0528_web` / `a0528_pms` on Postgres `:55322` for isolated E2E only |
| Local website `.env.local` | Points at **local** Supabase host `127.0.0.1:55321` (not production URL) |

### Environment variable classification (names only)

**Website — public / client (`VITE_*`)**

| Name | Class | Staging requirement |
|------|-------|---------------------|
| `VITE_SUPABASE_URL` | public | Staging project URL only |
| `VITE_SUPABASE_ANON_KEY` | public | Staging anon key |
| `VITE_APP_URL` | public | Staging site URL |
| `VITE_APP_ENV` | public | Must be `staging` (or `preview`) — never `production` on staging |
| `VITE_WHATSAPP_NUMBER` | public | Optional; prefer unset or test line |

**Website — server-only**

| Name | Class | Staging requirement |
|------|-------|---------------------|
| `SUPABASE_SERVICE_ROLE_KEY` | secret | Staging service role only |
| `PMS_URL` | config | Staging PMS origin |
| `PMS_SYNC_SECRET` | secret | Staging-only ≥16 chars; match PMS `WEBSITE_SYNC_SECRET` |
| `PAYSTACK_ENABLED` | flag | `false` / unset |
| `PAYSTACK_SECRET_KEY` | secret | **Unset** |
| `PAYSTACK_WEBHOOK_SECRET` | secret | **Unset** |
| `RESEND_API_KEY` | secret | **Unset** |
| `ADMIN_NOTIFY_EMAIL` | config | Optional staging inbox or unset |
| `SENTRY_DSN` | optional | Staging project DSN if used |

**PMS — public**

| Name | Class | Staging requirement |
|------|-------|---------------------|
| `NEXT_PUBLIC_SUPABASE_URL` | public | Staging PMS DB |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public | Staging anon |
| `NEXT_PUBLIC_APP_URL` | public | Staging PMS URL |
| `NEXT_PUBLIC_DEMO_MODE` | flag | **Unset / false** |
| `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY` | public | **Unset** |
| `NEXT_PUBLIC_SENTRY_DSN` | optional | Staging only |

**PMS — server-only**

| Name | Class | Staging requirement |
|------|-------|---------------------|
| `SUPABASE_SERVICE_ROLE_KEY` | secret | Staging only |
| `WEBSITE_SYNC_SECRET` | secret | Staging-only; match website |
| `WEBSITE_APP_URL` | config | Staging website URL |
| `MFA_OTP_SECRET` | secret | Staging-generated |
| `GUEST_SESSION_SECRET` | secret | Staging-generated |
| `CRON_SECRET` | secret | Staging-generated; disable or no-op risky crons |
| `PAYMENTS_ENABLED` | flag | `false` |
| `PAYSTACK_SECRET_KEY` | secret | **Unset** |
| `RESEND_API_KEY` / `RESEND_FROM` | secret | **Unset** |
| SMS/WhatsApp (`ARKESEL_*`, `TERMII_*`, `TWILIO_*`, `HUBTEL_*`, `NOTIFICATION_CHANNELS`) | secret/config | **Unset** |
| `DEMO_MODE` | flag | **Unset** |

### Local env presence (this workstation; values not printed)

Website `.env.local`: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_APP_URL`, `VITE_APP_ENV`, `SUPABASE_SERVICE_ROLE_KEY`, `PAYSTACK_ENABLED`.  
Absent locally: `PMS_URL`, `PMS_SYNC_SECRET`, `PAYSTACK_SECRET_KEY`, `RESEND_API_KEY`.  
`PAYSTACK_ENABLED` is falseish. `VITE_APP_ENV=local`. Supabase URL host is loopback.

PMS worktree: `.env.example` only (no `.env.local` in this clone).

### Reuse assessment

| Resource | Reuse for dedicated staging? |
|----------|------------------------------|
| Production Supabase (website or PMS) | **No** |
| Production Vercel Production env | **No** |
| PR Preview on production Vercel project with Production DB URLs | **No** (high bleed risk) |
| Roomtral DEMO_MODE project | **No** |
| Local `a0528_*` DBs | Dev/isolation only; not a hosted staging substitute |
| New Free Supabase org + 2 projects | **Yes** (preferred cheap path) |
| New Vercel Hobby/staging projects | **Yes** |

---

## 4. Recommended staging architecture

```
┌─────────────────────┐     bearer sync      ┌─────────────────────┐
│ Website staging     │◄────────────────────►│ PMS staging         │
│ Vercel project      │   PMS_SYNC_SECRET /  │ Vercel project      │
│ VITE_APP_ENV=staging│   WEBSITE_SYNC_SECRET│ (no DEMO_MODE)      │
└─────────┬───────────┘                      └─────────┬───────────┘
          │                                            │
          ▼                                            ▼
┌─────────────────────┐                      ┌─────────────────────┐
│ Supabase staging    │                      │ Supabase staging    │
│ mojo-website-stg    │                      │ mcs-pms-stg         │
│ (separate project)  │                      │ (separate project)  │
└─────────────────────┘                      └─────────────────────┘
```

**Do not** point Preview/Production of the live Vercel apps at these DBs until intentionally cut over.

**Minimum new resources (owner-authorized):**

1. Supabase organization for staging (Free) **or** paid seats if free-project quota is exhausted  
2. Two Supabase projects: website-stg, pms-stg  
3. Two Vercel projects (or one staging team with two projects): website-stg, pms-stg  
4. Staging-only secrets generated offline and stored in a vault  

---

## 5. Isolation and security controls

### Hard boundaries

1. Staging Supabase project refs ≠ production refs (compare URL host prefix before every migrate/deploy).  
2. Staging `PMS_SYNC_SECRET` / `WEBSITE_SYNC_SECRET` ≠ production.  
3. Staging service-role keys ≠ production.  
4. `PAYSTACK_ENABLED` / `PAYMENTS_ENABLED` false; Paystack secrets unset.  
5. `RESEND_API_KEY` and all SMS/WhatsApp provider keys unset.  
6. PMS crons that push occupancy/notifications: either unset `CRON_SECRET` matchers or disable cron entries on staging project (`vercel.json` crons empty for staging project config if needed).  
7. Fixtures use `*@example.test` emails and fictional phones.  
8. Tenant: use non-production hotel IDs; listing maps only for staging properties.  
9. `VITE_APP_ENV=staging` and `NEXT_PUBLIC_APP_URL` / `VITE_APP_URL` must not equal production domains.  
10. Auth redirect allow-lists on staging Supabase must not be required to include production domains for this exercise (keep staging URLs only).

### Technical enforcement checks (run before flag flip)

| Check | Pass criteria |
|-------|----------------|
| Env host audit | Staging app `VITE_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL` hosts match staging project refs only |
| Secret inequality | Staging sync secret hash ≠ production (compare fingerprints offline; never paste values into tickets) |
| Payment kill | HTTP probe to Paystack-backed routes returns disabled; env flags false |
| Notification kill | No Resend/SMS/WhatsApp keys; enquiry notify paths no-op or log-only |
| Bundle scan | Built client assets contain no `service_role`, sync secrets, or `sk_live` / `sk_test` Paystack secrets |
| Flag row | Staging `website_pricing_settings` starts `legacy,legacy` |
| RLS | Staging migrations leave RLS enabled; no `DISABLE ROW LEVEL SECURITY` |
| Data residency | `select count(*)` on staging enquiries/bookings/reservations uses only fixture tenants |

---

## 6. Migration prerequisites and order

### Website staging DB

Apply **in filename order** from a clean project (SQL Editor or `supabase db execute` against **staging only** — never `supabase db push` as a blind shortcut to production):

1. Foundation through launch/PMS link (see [LAUNCH_CHECKLIST.md](../LAUNCH_CHECKLIST.md) items 1–5)  
2. Occupancy / inventory hardening sequence (CP-A02 set)  
3. `20261111120000_category_inventory_foundation.sql`  
4. `20261111130000_listing_category_map_capacity.sql`  
5. `20261114100000_listing_pms_prices.sql`  
6. `20261114110000_pms_authoritative_quotes.sql`  
7. `20261114120000_enquiry_quote_identity.sql`  
8. `20261114130000_pms_stay_quote_identity.sql`  
9. **`20261124120000_annual_rate_compatibility.sql`** (additive; nullable `annual_rate`; extends accepted basis to `annual`; fails closed if annual selected without positive rate)

**Behavior:** Additive, backward compatible, does not flip `website_pricing_settings`.  
**Rollback:** Prefer forward-fix; column drops are possible but unnecessary if staging DB is disposable. Recreate staging project if schema is corrupted.  
**History note:** Hosted production lacks `annual_rate` today — staging must not be assumed identical to production until migrations are applied on staging.

### PMS staging DB

1. Contiguous numbered migrations `001`–`100` (includes `100_annual_rates.sql`) — verify with `npm run check:migrations`  
2. Website integration additives:  
   - `20261022000000_website_listing_map_category.sql`  
   - `20261112000000_website_enquiry_unallocated.sql`  
   - `20261112000001_allocate_room_on_transition.sql`  
   - `20261112000002_transition_room_hotel_guard.sql`  

**Compatibility:** App tip `f4db80c` expects category-authoritative quotes + explicit annual `rateType` + website ingest/confirm APIs.

### Special handling

- Do not edit already-applied migration files; additive only.  
- If staging migration history table is empty, apply full ordered set once and record versions.  
- Never use production dump containing real guests as staging seed.

---

## 7. Deployment sequence (do not execute yet)

1. **Authorize** owner spend/quota for new Supabase + Vercel projects.  
2. Create **PMS staging Supabase**; apply PMS migrations (§6). Seed one test hotel/category/rooms with nightly/weekly/monthly + optional annual.  
3. Deploy **PMS staging app** at `f4db80c` with staging env (§3). Health: `/api/health`, `/api/ready`, `/login`.  
4. Verify **PMS website APIs**: `/api/website/quotes` (bearer), enquiry ingest/confirm; unauthorized rejected.  
5. Create **Website staging Supabase**; apply website migrations through annual compatibility. Seed published test listing(s).  
6. Deploy **Website staging app** at `afd8c32` (or docs-branch tip if only docs differ) with staging env.  
7. Push **listing-category maps** and **verified list prices** (including annual when present) staging→staging.  
8. Confirm flags **`legacy,legacy`**; smoke browse listings (legacy catalog pricing).  
9. In **one transaction** on staging only: set `public_listing_price_source` and `new_enquiry_quote_source` to `pms`.  
10. Run **Request-to-Book** acceptance (quote → enquiry → PMS confirm → `approve_enquiry` → booking; amount parity).  
11. On any critical failure: set both flags back to `legacy` in one transaction; stop.

---

## 8. Real-application browser E2E plan

Isolated HTML fixture (`cp-a05-29-browser-smoke.mjs`) is **not** sufficient for staging gate.

### Coverage matrix

| Area | Desktop | Mobile | Automation today |
|------|---------|--------|------------------|
| Listing + category display | ✓ | ✓ | Partial (unit/E2E harness); **no Playwright against Vite app** |
| Dates + rate-plan UI | ✓ | ✓ | Unit + fixture only |
| Explicit annual selection | ✓ | ✓ | Fixture smoke only |
| PMS quotation amount | ✓ | ✓ | API/harness |
| Guest enquiry submit | ✓ | ✓ | SQL-simulated in approval harness |
| Admin approval | ✓ | — | RPC harness |
| Website↔PMS identity | — | — | Harness |
| Missing annual / stale / expired / unavailable / duplicate | ✓ | ✓ | API tests; **UI gaps** |
| Auth / admin RBAC | ✓ | ✓ | Partial |
| Secrets not in client | ✓ | ✓ | Fixture + build discipline |

### Proposed staging Playwright suite (to author when apps are live)

Target: staging URLs only; `storageState` for admin; fictional guest.

1. Guest: open property → select dates (non-year) → no annual control or annual disabled → quote → submit → success.  
2. Guest: exact year + annual available → select Annual → amount = category annual → submit.  
3. Guest: exact year + no annual rate → annual unavailable / error; no silent monthly.  
4. Guest: stale/expired fingerprint path → clear error.  
5. Admin: approve → booking; PMS reservation id/status/amount match.  
6. Duplicate submit / idempotent ingest.  
7. Inventory unavailable → guest/admin messaging.  
8. Bundle/network assert: responses lack service-role and sync secrets.

**Missing automation (blocker for “fully automated staging gate”):** Playwright project wired to TanStack Start website + PMS admin UI; CI job against staging URLs; visual mobile project (`pixel` / iPhone profile).

---

## 9. Infrastructure cost assessment

Sources: [Vercel Hobby](https://vercel.com/docs/plans/hobby), [Supabase Pricing](https://supabase.com/pricing), [Supabase billing docs](https://supabase.com/docs/guides/platform/billing-on-supabase) (retrieved 2026-11-24).

| Option | Est. monthly | Notes |
|--------|--------------|-------|
| **A. Free staging org** — 2 Supabase Free projects + 2 Vercel Hobby apps | **$0** | Supabase Free: max **2 active** projects; **pause after ~1 week** inactivity. Vercel Hobby: free with fair-use limits; limited runtime logs. |
| **B. Pro Supabase org** for staging (2 Micro projects) | **~$35** | Pro $25 + second Micro ~$10 after $10 credit covers first ([pricing examples](https://supabase.com/pricing)). No pause. |
| **C. Attach staging DBs to existing Pro org** | +~$10–20 / extra project | Only if org already Pro; still need isolation from prod data. |
| Paystack / Resend / SMS | **$0** | Disabled on staging. |

**Owner approval required before:** creating paid Supabase org, upgrading to Pro, adding Vercel Pro seats, or attaching custom domains.

**Recommendation:** Prefer **Option A** for the first staging spike; ping apps weekly or accept pause. If pause breaks the release window, escalate to **Option B**.

---

## 10. Rollback and failure procedures

See companion [CP-A05.30_STAGING_RUNBOOK.md](./CP-A05.30_STAGING_RUNBOOK.md).

Summary:

- **Flag rollback:** both pricing sources → `legacy` in one transaction.  
- **App rollback:** redeploy previous known-good staging deployment / unset staging domain.  
- **DB rollback:** disposable staging → recreate project; do not “fix forward” on production.  
- **Stop conditions:** any write detected against production refs; payment/notification provider calls; amount mismatch; RLS disabled; secret leakage in client.

### GO/NO-GO gates

| Gate | GO means | NO-GO if |
|------|----------|----------|
| **G0 Provisioning** | Owner approves new projects/secrets | Budget unclear; free quota exhausted without paid approval |
| **G1 Staging activation** | Migrations applied on staging; apps healthy; flags flipped only on staging; acceptance passed | Any production touch; payment keys present; amount/identity mismatch |
| **G2 Production release** | Separate future checkpoint after staging soak | Staging incomplete; website feat still diverged from `main`; annual migration not reviewed for prod |

---

## 11. New local commits

Recorded when this file is committed on `docs/cp-a05-30-staging-preflight` (see report). Application SHAs above unchanged by docs-only commits.

---

## 12. Remaining blockers

1. **No hosted staging projects yet** (by design this checkpoint).  
2. Website feature branch **unpushed** and **2 commits behind `origin/main`** — reconcile before production merge (not required to *provision* staging from the feature tip).  
3. PMS feature branch **unpushed relative to its 9 commits** (ahead of `origin/main`) — merging to `main` would engage **production** deploy path; staging must use a **separate** Vercel project or protected non-production target.  
4. Real-app Playwright suite **not written**.  
5. Free Supabase **2-project** limit may conflict if personal/org free slots are already used by production.  
6. Production website still lacks `annual_rate` migration — staging schema will intentionally diverge ahead of prod.  
7. Owner authorization not yet granted for provisioning.

---

## 13. Recommendation

**GO for owner authorization to provision Option A (free) dedicated staging stack.**  

**NO-GO** for: executing provisioning without approval; any production deploy/merge/push; hosted migrations on production; feature-flag flip on production; payments/notifications; spending without explicit approval.
