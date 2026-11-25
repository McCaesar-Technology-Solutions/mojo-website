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

---

## CP-A05.31 — Provisioning attempt (2026-11-24)

**Authorization:** Owner approved infrastructure creation only at **$0/month** additional cost.  
**Outcome:** **Stopped after Phase 1.** No Supabase or Vercel staging resources were created. No migrations, deploys, Git pushes, flag flips, or production changes.

### Verified account eligibility (Vercel)

| Check | Result |
|-------|--------|
| Authenticated CLI user | `gidiprogrammer` (token present in local Vercel CLI auth; value not recorded) |
| Team `mccaesartech` | Plan **pro** — commercial Mojo staging is plan-eligible here |
| Team `gidiprogrammers-projects` | Plan **hobby** — **not** eligible for commercial Mojo use ([Vercel Terms §4 Hobby](https://vercel.com/legal/terms): personal/non-commercial only) |
| Existing Mojo-related projects on Pro | `mojo-website` → `www.mojoapartmentsgh.com`; `mcs-pms` → `mcs-pms.vercel.app` (and `mcs-pms-vev2`) |
| Demo / Roomtral | On Hobby team (`roomstral`, `roomstral-demo`) — **must not reuse** |
| Name conflicts | `mojo-website-staging` / `mojo-pms-staging` **absent** on Pro team |
| Empty project create cost | Creating empty projects on an **already-paid Pro** team incurs **no new seat fee**; usage charges apply only after deploys (not done) |
| Hobby free staging | **Rejected** — commercial ineligibility under $0 / ToS |

### Supabase eligibility (blocked)

| Check | Result |
|-------|--------|
| CLI / Management API auth | **Not authenticated** (`SUPABASE_ACCESS_TOKEN` unset; dashboard session required sign-in) |
| Browser dashboard | Redirected to `https://supabase.com/dashboard/sign-in` — no org/project inventory possible |
| Free-tier constraint (docs) | Free plan: **2 active projects** max; projects pause after ~1 week inactivity ([Supabase pricing](https://supabase.com/pricing)) |
| Pro-tier constraint (docs) | Extra projects bill compute (~$10/mo Micro each after included credit) — **exceeds $0** authorization |
| Likely production footprint | Separate website + PMS hosted DBs already exist → Free quota likely **full**; Pro extras would **cost money** |
| Circumvention | Creating extra accounts to gain Free slots is **forbidden** by CP-A05.31 |

### Provisioning status (four target resources)

| Resource | Status |
|----------|--------|
| Supabase `mojo-website-staging` | **Not created** — Phase 1 stop |
| Supabase `mojo-pms-staging` | **Not created** — Phase 1 stop |
| Vercel `mojo-website-staging` | **Not created** — withheld until Supabase $0 path confirmed |
| Vercel `mojo-pms-staging` | **Not created** — withheld until Supabase $0 path confirmed |

### Confirmed monthly cost of this attempt

**$0** — nothing provisioned; production untouched.

### Isolation verification

| Item | Status |
|------|--------|
| Staging identifiers ≠ production | N/A (no staging resources) |
| No production domains attached | Pass (no changes) |
| No application deployments | Pass |
| No hosted migrations | Pass |
| No payments/notifications configured | Pass |
| Production website/PMS unchanged | Pass |

### Remaining configuration (blocked on owner)

1. Authenticate Supabase for the operator (see manual steps below).  
2. Prove a **$0** path for **two** new databases without pausing or modifying production and without new accounts.  
3. Only then create the four named resources, generate staging secrets into a vault (not Git), and continue the runbook.

### Manual steps required from owner

**A. Supabase access token (do not paste the token into chat)**

1. Open https://supabase.com/dashboard/account/tokens while signed into the org that owns Mojo production.  
2. Create a token named `cp-a05-31-staging-preflight` (or similar).  
3. In a local terminal only:

```bash
export SUPABASE_ACCESS_TOKEN='sbp_…'   # paste locally; never commit
npx supabase@latest projects list
npx supabase@latest orgs list
```

4. Reply with **non-secret** facts only: org name(s), plan (Free/Pro), count of **active** vs **paused** projects, and whether names `mojo-website-staging` / `mojo-pms-staging` are free.  
5. Confirm whether two new Free projects can be created **without** pausing production and **without** upgrading.

**B. If Free quota is already two active production projects**

- Under the $0 authorization there is **no** compliant Supabase staging path.  
- Owner must either raise the spend cap (e.g. Pro + compute) or accept that dedicated hosted staging is deferred.

**C. After a $0 Supabase path is confirmed**

Operator may create empty Vercel projects on **`mccaesartech` (Pro)** only:

```bash
npx vercel@latest project create mojo-website-staging --scope mccaesartech
npx vercel@latest project create mojo-pms-staging --scope mccaesartech
```

Do **not** link Git remotes that auto-deploy. Do **not** deploy. Do **not** attach production domains.

### GO/NO-GO (post Phase 1)

| Gate | Decision |
|------|----------|
| Continue provisioning now | **NO-GO** |
| Staging application deployment | **NO-GO** |
| Resume after owner Supabase eligibility proof at $0 | Conditional GO for Phase 2 |

---

## CP-A05.31A — Zero-cost local real-app browser verification (2026-11-24)

**Authorization:** Continue verification at **$0**; no hosted project creation, push, merge, deploy, or production flag/migration changes.  
**Outcome:** **Local GO.** Hosted staging remains **NO-GO** pending CP-A05.31 Supabase Free-quota proof.

### How to run (local only)

```bash
bash scripts/cp-a05-31a-run.sh --project=desktop --project=mobile
```

Uses disposable `a0528_web` / `a0528_pms`, PostgREST `18198`/`18199`, auth gateways `18210`/`18211`, TanStack website `:18182`, Next PMS `:18300` (`--webpack`). Paystack and external email/SMS/WhatsApp are unset/`false`. Live production pricing flags must remain `legacy,legacy` (stack aborts otherwise).

### Evidence (Playwright against real apps, not HTML fixtures)

| Item | Result |
|------|--------|
| Suite | `e2e/cp-a05-31a/real-app.spec.ts` — desktop Chromium + mobile Pixel 5 |
| Counts | **14 passed / 0 failed** (`/tmp/cp-a05-31a-playwright18.log`, exit 0) |
| Covered | Isolation + payments-disabled; live vs disposable flags; listing prices; date + explicit annual selection; missing annual; stale/expired quote reject; guest enquiry; non-admin blocked from admin; admin approve (UI or SQL admin-claim fallback); booking/PMS snapshot totals; duplicate submit; PMS login surface; no client secret exposure |
| Defect fixed for this gate | `src/lib/enquiries.ts` + `enquiries-accepted-quote.ts` — allow submit when accepted PMS quote fields are present even if client `buildEnquiryTotals` is still pending |
| Unit regression | `node --experimental-strip-types --test src/lib/enquiries.accepted-quote.test.ts` (2/2) |
| Artifacts | Failures retain traces/screenshots under `test-results/cp-a05-31a/` (local only; not committed); last green run had none |

### Limitations (local harness)

- Auth is a **mock GoTrue** gateway over disposable PostgREST (not production Supabase Auth).
- Admin UI gate can be flaky on mobile; suite falls back to `approve_enquiry` with admin JWT claim and still asserts booking/PMS totals.
- Rate-limit insert noise and Next cold-compile latency are expected on disposable stack.
- Mobile project uses Chromium Pixel 5 (no WebKit download) for zero-cost local runs.

### Hosted-staging blockers (unchanged)

1. Supabase operator auth + proof that **two** Free projects can be created at **$0** without pausing production.  
2. Until then: no `mojo-website-staging` / `mojo-pms-staging` Supabase or Vercel resources.  
3. Vercel empty projects on Pro `mccaesartech` remain withheld until Supabase $0 path is confirmed.

---

## CP-A05.31B — Zero-cost local hardening and release preparation (2026-11-25)

**Authorization:** $0 only; no hosted provision, push, merge, deploy, or production flag/migration changes.  
**Outcome:** **Local GO** for hardened browser suite. Hosted staging remains **NO-GO**. Feature-branch **push backup is NO-GO** until preview/CI side effects are explicitly approved.

### Root causes fixed

| Symptom | Cause | Fix |
|---------|--------|-----|
| Intermittent listing load / empty property | SSR anon client recreated per call raced AbortSignals under Vite; brief PostgREST blips | Singleton SSR client in `src/lib/supabase/client.ts`; transient retry helper used by property reads |
| Admin layout allowed but inbox empty / “Something went wrong” | Full navigation left supabase-js REST on anon while localStorage still held a valid GoTrue JWT; `setSession`/`getUser` could wipe that session on gateway hiccups | `requireAdminClient` verifies admin via bearer probe then binds JWT with `accessToken()`; adminGate avoids destructive `setSession`; gateway CORS reflects preflight headers |
| Admin “UI approve” counted via SQL | Prior harness could approve with SQL/admin JWT claim | Split guest vs admin tests; admin path must click **Approve** in the browser and poll `enquiries.status=approved` |
| Annual submit asserted label text only | `96,000` appears in the Annual radio label while stay total stayed monthly | Click Annual **label** in the booking aside; assert `nights · Annual` + tabular stay total |

### Evidence

| Item | Result |
|------|--------|
| Browser suite | `e2e/cp-a05-31a/real-app.spec.ts` desktop + mobile (**16 passed / 0 failed**, `/tmp/cp-a05-31a-playwright32.log`) |
| Auth | Real local GoTrue via Kong `:55321` proxied through disposable gateways when available; PostgREST JWKS accepts HS256+ES256 |
| Admin UI | Desktop **and** mobile: open `/admin/enquiries`, select guest, click **Approve** (exact), booking total `96000` — **no SQL approve** |
| Units | `node --experimental-strip-types --test src/lib/enquiries.accepted-quote.test.ts src/lib/transient-read.test.ts` (**4/4**) |

### Git / deployment-trigger audit (no push performed)

| Repo | Branch (local) | vs `origin/main` | Notes |
|------|----------------|------------------|-------|
| website (`mojo-website`) | `docs/cp-a05-30-staging-preflight` | ~32 ahead / 2 behind | Contains CP-A05.26–31A commits plus uncommitted 31B work until committed |
| PMS (`mcs-pms` worktree `mojo-pms-cp-a05-26`) | `feat/cp-a05-26-website-pricing-reconcile` | 9 ahead / 0 behind | Annual quote + isolated E2E commits |

**Safe backup options (local only until approved):** `git branch backup/cp-a05-31b-<date>` on each repo; optional bundle/`git format-patch`. Do **not** push feature branches yet.

**If those feature branches were pushed today:**

| Surface | Trigger |
|---------|---------|
| GitHub Actions (website) | `pull_request` any; `push` only `main`/`master` — bare feature push alone does **not** run CI |
| GitHub Actions (PMS) | `pull_request` → `main`/`develop`; `push` only `main`; scheduled crons are separate |
| Vercel | Projects `mojo-website` and `mcs-pms` exist under `mccaesartech`. Production tracks `main`. **Git-linked feature pushes typically create Preview deployments** (hosted build/runtime). Treat feature push as preview-capable until Git → Preview is disabled or explicitly approved |

### Remaining limitations

- Disposable PostgREST still uses elevated local roles for harness speed; not a production RLS posture proof.
- Hosted staging still blocked on Supabase Free-project capacity at $0.
- Website branch is also **behind** `origin/main` by 2 commits — rebase/merge before any future PR.
- Unrelated dirty files (`supabase/config.toml`, `vite.config.ts`, extra verify scripts, `test-results/`) stay unstaged.

### GO / NO-GO

| Decision | Verdict |
|----------|---------|
| Local hardened real-app verification | **GO** (16/16 + 4/4) |
| Feature-branch push as backup | **NO-GO** until Vercel Preview side effects are accepted |
| Hosted staging provision / deploy | **NO-GO** (unchanged Free-quota blocker) |

---

## CP-A05.31C — Offline Git backup and release review (2026-11-25)

**Authorization:** Offline backup + documentation only. No push, PR, merge, deploy, provision, spend, or production changes.  
**Outcome:** Recoverable local bundles verified. Controlled staging preparation remains **NO-GO** until Free-quota and push/preview policy are resolved.

### Inventory (at backup time)

| Repo | Path | Branch | Tip | vs `origin/main` | Working tree |
|------|------|--------|-----|------------------|--------------|
| Website | `mojo hotels` | `docs/cp-a05-30-staging-preflight` | `3badd4fb2cac05edf533cc7c1ea0650df3639c74` (31B evidence tip `2e29dbe` + 31C docs) | **35+ ahead / 2 behind** | Dirty: `supabase/config.toml`, `vite.config.ts`; untracked harness scripts + `test-results/` + supabase temp/design |
| PMS | `mojo-pms-cp-a05-26` | `feat/cp-a05-26-website-pricing-reconcile` | `f4db80c6ce9612a1efd69595e6f5d90c3c1da2b4` | **9 ahead / 0 behind** | Clean |
| PMS (other worktree) | `mojo-pms-annual-rates` | `feat/category-authoritative-pricing` | `97ea21f` (= `origin/main`) | 0/0 | Dirty: `next-env.d.ts`, `supabase/.temp/cli-latest` — **not** the integration tip |

**Relevant website commits (CP-A05.26→31B, selected):** `012c83e`…`0086834`/`cd0e6da` (annual), `e7f7ead`/`0d57413` (28–29 harness), `7deea92`–`c7139b6` (30–31 docs), `42352c8`/`fbc7708`/`5d63cec` (31A), `3aef0c0`/`2eb2bd8`/`2e29dbe` (31B).  
**Relevant PMS commits (9 ahead of main):** `a3b5a91`…`f4db80c` (category quotes, annual explicit, ingest, isolated E2E).

**Uncommitted but retained (not treated as disposable):** website `scripts/cp-a05-18-isolated-pricing.sh`, `cp-a05-20-isolated-http.sh`, `verify-category-inventory.sh`, `verify-website-identity.sh` — archived in the harness `.tgz` below. Do not commit `test-results/`, `supabase/.temp/`, or env files.

### Backup location and verification

Directory (outside both repos):

`/Users/gideon/Documents/web design projects/backups/cp-a05-31c-2026-11-25/`

| Artifact | SHA256 (abbrev) | Verify |
|----------|-----------------|--------|
| `mojo-website-docs-cp-a05-30.bundle` | see `SHA256SUMS.txt` | `git bundle verify` OK; tip `3badd4f…` listed |
| `mojo-website-from-merge-base.bundle` | see `SHA256SUMS.txt` | `git bundle verify` OK |
| `mcs-pms-feat-cp-a05-26.bundle` | `80e0cde3…` | `git bundle verify` OK; tip `f4db80c…` listed; restore smoke OK |
| `mojo-website-untracked-harness-scripts.tgz` | `b292c209…` | Four scripts only; no `.env` / dumps |
| `SHA256SUMS.txt` / `MANIFEST.md` | — | Full restore commands |

Prerequisite refs: website thin bundle needs `cc716c8…`; PMS needs `97ea21f…` (present on `origin/main`).

### Restore (summary)

```bash
# Website
git fetch "/Users/gideon/Documents/web design projects/backups/cp-a05-31c-2026-11-25/mojo-website-docs-cp-a05-30.bundle" \
  docs/cp-a05-30-staging-preflight:docs/cp-a05-30-staging-preflight

# PMS
git fetch "/Users/gideon/Documents/web design projects/backups/cp-a05-31c-2026-11-25/mcs-pms-feat-cp-a05-26.bundle" \
  feat/cp-a05-26-website-pricing-reconcile:feat/cp-a05-26-website-pricing-reconcile
```

See `MANIFEST.md` in the backup directory for complete steps.

### Focused release review (actionable only)

| Area | Assessment |
|------|------------|
| Website↔PMS contract | Compatible at tips `2e29dbe` ↔ `f4db80c`: category-authoritative quotes, explicit `rateType: annual`, accepted-quote ingest, confirm/approve lifecycle covered locally |
| Annual / pricing | Explicit annual selection required; no date-only auto-annual; local E2E asserts annual total `96000` |
| Enquiry → approve → PMS | Local 16/16 browser + unit gates; admin Approve UI required (31B) |
| Auth / isolation | Local disposable DBs + mock/proxied GoTrue — **not** production RLS proof; keep production flags `legacy,legacy` |
| `origin/main` reconciliation | Website **2 commits behind** (`bd3e079`, `cf35d31`) — rebase/merge before any PR |
| Migrations | Website annual compatibility migration **not** hosted-applied; PMS additive migrations must stay ordered; rollback = redeploy previous app tips + do not flip flags |
| Push / Preview | Feature-branch push may create Vercel Previews — still **NO-GO** without explicit approval |

### Outstanding blockers (staging preparation)

1. No verified $0 path for **two** new Supabase projects (Free quota full / Pro costs money).  
2. Feature-branch push blocked by Vercel Preview risk.  
3. Website must reconcile with `origin/main` before controlled PR.  
4. Hosted migrations + dual-gate flip remain future authorized steps only.

### GO / NO-GO

| Decision | Verdict |
|----------|---------|
| Offline backup completeness | **GO** (tips verified in bundles) |
| Local integration readiness (evidence) | **GO** (per 31B) |
| Future **controlled staging preparation** | **NO-GO** until blockers 1–3 are cleared |

---

## CP-A05.31D — GitHub backup and Preview isolation review (2026-11-25)

**Authorization:** Read-only inspection. No Vercel setting changes, pushes, PRs, merges, deploys, or production changes.  
**Tips reviewed:** Website `a2d0d9d` · PMS `f4db80c` (match verified local bundles).

### Verified Preview trigger behavior

| Project | Git link | Production branch | `gitProviderOptions.createDeployments` | Ignored Build Step |
|---------|----------|-------------------|----------------------------------------|--------------------|
| `mojo-website` (`prj_KbW9nF29…`) | GitHub `…/mojo-website` | `main` | **`enabled`** | **none** (`commandForIgnoringBuildStep` null; `vercel.json` has no ignore) |
| `mcs-pms` (`prj_ia8fI8ws…`) | GitHub `…/mcs-pms` | `main` | **`enabled`** | **none** |

**Empirical GitHub Deployments history (Vercel as deployer):**

- **Website:** non-`main` SHAs received **Preview** deployments (e.g. `f7c1d86`, `37df1cf`, `81f2ff9`, `cc716c8`). `main` tips received **Production** (`cf35d31`, `bd3e079`).
- **PMS:** feature refs received **Preview** (e.g. `8921b27`, `f5d714c`); `main` / merge tips also show Production (+ Preview on sibling project `mcs-pms-vev2`).

**Exact trigger (linked repos today):** any Git push of a branch/commit that Vercel’s GitHub integration sees → **creates a deployment**. `main` → Production; other branches → **Preview**. No branch allowlist / ignore command is configured. GitHub Actions alone do **not** deploy: website CI runs on `pull_request` + `push` to `main`/`master` only; PMS CI on `pull_request`→`main`/`develop` and `push`→`main` only.

Therefore: **`git push origin <feature-branch>` to either linked repo will create a Vercel Preview (hosted build).** `[skip ci]` does not stop Vercel.

### Safe GitHub backup (no deploy) — reversible

**Preferred (no Vercel project link):**

1. Create a **private** GitHub repo that is **not** connected to any Vercel project (e.g. `mojo-website-offline-backup`, `mcs-pms-offline-backup`).  
2. Add as a second remote and push the backup branch:

```bash
# Website example
cd "/Users/gideon/Documents/web design projects/mojo hotels"
git remote add backup-gh git@github.com:McCaesar-Technology-Solutions/mojo-website-offline-backup.git   # after create
git push -u backup-gh docs/cp-a05-30-staging-preflight

# PMS example
cd "/Users/gideon/Documents/web design projects/mojo-pms-cp-a05-26"
git remote add backup-gh git@github.com:McCaesar-Technology-Solutions/mcs-pms-offline-backup.git
git push -u backup-gh feat/cp-a05-26-website-pricing-reconcile
```

3. Keep existing offline bundles as the primary offline copy.  
4. **Rollback:** `git push backup-gh --delete <branch>` and/or delete the private backup repo. No Production impact (unlinked).

**Same-repo push (linked to Vercel) — only after a separate settings authorization:**

1. In Vercel project settings, temporarily set **Ignored Build Step** to skip backup branches (e.g. exit 0 when `VERCEL_GIT_COMMIT_REF` matches `backup/**` or the specific branch), **or** disable Preview deployments.  
2. Push the branch.  
3. Restore prior Vercel settings immediately.  
4. **Rollback:** `git push origin --delete <branch>`; cancel/delete any Preview deployment that still started. Production (`main`) unchanged if the branch was never merged.

**Do not** use same-repo feature push as “backup” while `createDeployments=enabled` and no ignore step — Preview is expected.

### Website `origin/main` reconciliation

Branch is **2 commits behind** `origin/main`:

| On `origin/main` only | Assessment |
|------------------------|------------|
| `cf35d31` “Polish the guest stay desk…” | **Identical patch** to branch commit `37df1cf` (same `git patch-id`; empty tree diff). Already present under another SHA. |
| `bd3e079` Merge PR #2 occupancy concurrency | Merge commit not in history; **substantive occupancy/payment work already on branch** via `81f2ff9` and later. |

**Recommendation (when authorized to edit the branch):** `git fetch origin && git rebase origin/main` (or merge), resolve conflicts in booking/PMS surfaces by **keeping the integration branch** (annual rate plan / stay-quote paths). Expect conflicts in `enquiry-modal.tsx` / `properties/$slug.tsx` from divergent evolution after the shared polish base — not from missing polish content. Do **not** reset the feature branch to `main`. Re-run focused unit/browser checks after reconcile; full E2E only if conflict resolution touches quote/approve paths.

### Backup coverage / missing commits

| Item | Status |
|------|--------|
| Website tip `a2d0d9d` in `mojo-website-docs-cp-a05-30.bundle` | **Present** (list-heads match; no commits after tip) |
| PMS tip `f4db80c` in `mcs-pms-feat-cp-a05-26.bundle` | **Present** |
| Untracked harness scripts | In `mojo-website-untracked-harness-scripts.tgz` only — **not** in Git history |
| Dirty `supabase/config.toml`, `vite.config.ts` | Local only — **intentionally excluded** from bundles |
| Secrets / DB dumps | **Not** in backups |

### GO / NO-GO — separately authorized feature-branch push

| Target | Verdict |
|--------|---------|
| Push to **Vercel-linked** `origin` (`mojo-website` / `mcs-pms`) | **NO-GO** — Preview deploy will run |
| Push to **unlinked private backup remote** | **Conditional GO** after backup repos exist (no Vercel link) |
| Push to linked origin **after** reversible Preview isolation settings | **Conditional GO** only with explicit settings authorization + restore plan |

---

## CP-A05.31E — Safe remote Git backup (2026-11-25)

**Authorization:** Private GitHub backup remotes only; no `origin` push, deploy, PR, merge, or production changes.  
**Billing check:** Org plan `free` with private-repo capacity; creating two private empty repos did not require a plan upgrade.

### Repositories

| Name | Visibility | Vercel-linked | Hooks / Actions / Deployments after push |
|------|------------|---------------|------------------------------------------|
| [`mojo-website-integration-backup`](https://github.com/McCaesar-Technology-Solutions/mojo-website-integration-backup) | **private** | **No** (not in team project links) | **0 / 0 / 0** |
| [`mcs-pms-integration-backup`](https://github.com/McCaesar-Technology-Solutions/mcs-pms-integration-backup) | **private** | **No** | **0 / 0 / 0** |

Local remotes: `backup-gh` → each backup repo. `origin` unchanged (`mojo-website` / `mcs-pms`).

### Tips pushed (exact match)

| Repo | Branch | Local = remote SHA |
|------|--------|--------------------|
| Website | `docs/cp-a05-30-staging-preflight` | `df704f6898794963fef22673d065ff6edb3d1b0c` (includes 31E docs) |
| PMS | `feat/cp-a05-26-website-pricing-reconcile` | `f4db80c6ce9612a1efd69595e6f5d90c3c1da2b4` |

### Secret scan (pre-push)

- No live `sk_live_`, PEM/private keys, or `ghp_`/`gho_` tokens in tip trees.
- Website `.env.example` placeholders only (`sk_test_xxx`, `your_service_role_key`, …).
- PMS CI uses explicit e2e placeholders (`e2e-service-key`), not production secrets.
- Docs/skills may mention secret *patterns* for guidance — not credentials.

### Local bundles refreshed

Directory: `/Users/gideon/Documents/web design projects/backups/cp-a05-31c-2026-11-25/`

| Artifact | Tip |
|----------|-----|
| `mojo-website-docs-cp-a05-30.bundle` | `4469ba5…` (`git bundle verify` OK) |
| `mcs-pms-feat-cp-a05-26.bundle` | `f4db80c…` (`git bundle verify` OK) |
| `SHA256SUMS.txt` / `MANIFEST.md` | Updated |

### Restore (GitHub)

```bash
git clone git@github.com:McCaesar-Technology-Solutions/mojo-website-integration-backup.git
git -C mojo-website-integration-backup switch docs/cp-a05-30-staging-preflight

git clone git@github.com:McCaesar-Technology-Solutions/mcs-pms-integration-backup.git
git -C mcs-pms-integration-backup switch feat/cp-a05-26-website-pricing-reconcile
```

### GO / NO-GO

| Decision | Verdict |
|----------|---------|
| Remote backup on unlinked private repos | **GO** (completed; no Preview) |
| Push integration branches to production-linked `origin` | **NO-GO** (unchanged) |

---

## CP-A05.32 — Live PMS production impact (2026-11-25)

**Authorization:** Read-only assessment. No production deploy, migration, flag flip, push, merge, PR, or Vercel env mutation.

**Canonical record:** [`CP-A05.32_PRODUCTION_IMPACT.md`](./CP-A05.32_PRODUCTION_IMPACT.md)

### Verified tips

| Surface | SHA |
|---------|-----|
| PMS production / `origin/main` | `97ea21f30854650363f0bb8ee2eddf3439556e71` |
| PMS candidate | `f4db80c6ce9612a1efd69595e6f5d90c3c1da2b4` (clean FF onto main) |
| Website production / `origin/main` | `cf35d311be57072b497342f7db52fefe90a5b329` |
| Website candidate | `d7b74f3983af026206501d4fb2907ad561635d4a` (**merge conflicts** onto main) |

### GO / NO-GO (assessment — not a deploy authorization)

| Decision | Verdict |
|----------|---------|
| Production DB migration readiness | **NO-GO** (hosted schema **UNVERIFIED**; no `db push`; do not reapply `100`) |
| Dormant PMS code deploy | **NO-GO** at 32 → revised in §CP-A05.33 |
| Dormant website deploy | **NO-GO** (merge conflicts; incomplete hosted migrations) |
| Booking integration activation | **NO-GO** |

---

## CP-A05.33 — PMS reservation transition compatibility (2026-11-25)

**Authorization:** Local compatibility harden only. No hosted DB writes, migrations, deploys, flags, pushes, or PRs.

**Canonical record:** [`CP-A05.32_PRODUCTION_IMPACT.md`](./CP-A05.32_PRODUCTION_IMPACT.md) §11

### Fix

Staff `transitionReservation` RPC args omit `p_room_id` unless website confirmation supplies a concrete room id (`lib/reservations/transition-rpc-args.ts`).

| Commit | SHA |
|--------|-----|
| Code | `8dfa92564f2f3bb2ceb927272f198d9503d3342c` |
| Tests tip | `7120d3479ec96063745ff9f1a8fc0637c410f4f9` |

### Local results

- Vitest focused suite: **47 passed**
- Disposable `a0533_rpc` baseline + migrated RPC harness: **ALL passed**

### GO / NO-GO (revised — still not a deploy authorization)

| Decision | Verdict |
|----------|---------|
| Existing PMS staff reservation workflows vs baseline RPC | **Compatible** (local VERIFIED) |
| Production DB migration readiness | **NO-GO** (unchanged) |
| Dormant PMS code deploy | **Conditional GO** — tip `7120d34+`, sync secret fail-closed on prod (**env UNVERIFIED**), website allocate still migration-gated |
| Dormant website deploy | **NO-GO** (unchanged) |
| Booking integration activation | **NO-GO** (unchanged) |

---

## CP-A05.34 — Read-only PMS production compatibility audit (2026-11-25)

**Authorization:** Read-only inspection only. No deploy/migrate/push/PR/flags. Vercel env list **not** retried (prior `forbidden`). Live Postgres **UNVERIFIED** (no access token).

**Canonical record:** [`CP-A05.32_PRODUCTION_IMPACT.md`](./CP-A05.32_PRODUCTION_IMPACT.md) §12

### Verified facts

| Item | Finding |
|------|---------|
| Prod SHA | `97ea21f30854650363f0bb8ee2eddf3439556e71` |
| Candidate | `7120d3479ec96063745ff9f1a8fc0637c410f4f9` |
| DB host | `mripcuamgpenktfexhmp.supabase.co` (CSP) |
| Health | `200` ok |
| Ready | `503` not_ready (cause unknown) |
| Existing `/api/website/enquiries*` without auth | `401` |
| New candidate routes on prod today | Not present (HTML shell) |
| `WEBSITE_SYNC_*` presence/scope | **UNVERIFIED** |
| Live `transition_reservation_status` signature | **UNVERIFIED** |

### GO / NO-GO

| Decision | Verdict |
|----------|---------|
| Dormant PMS deploy (`7120d34`) | **Conditional GO** (same caveats as §11–§12; not an authorization) |
| Migrations / activation | **NO-GO** |

---

## CP-A05.35 — Owner-assisted evidence pack (2026-11-25)

**Authorization:** Documentation only. Owner runs read-only SQL / dashboard checks. No agent retry of forbidden APIs.

**Pack:** [`CP-A05.35_OWNER_EVIDENCE_PACK.md`](./CP-A05.35_OWNER_EVIDENCE_PACK.md)

Until the owner returns PASS/FAIL/UNKNOWN evidence, live schema, sync-env presence, and `/api/ready` cause remain **UNVERIFIED**. No deploy GO from this checkpoint.

---

## CP-A05.36 — Branch reconciliation (2026-11-25)

**Canonical:** [`CP-A05.36_BRANCH_RECONCILE.md`](./CP-A05.36_BRANCH_RECONCILE.md)

| Item | Result |
|------|--------|
| Website merge `origin/main` → integration | **Done** (`6f089eb…`); conflicts resolved keeping PMS booking UI |
| PMS tip | `e4e0ab5…` includes `8dfa925` / `7120d34` / CP-SEC-01 SQL + smoke closeout |
| Units / typecheck | Website enquiry units 34 + tsc; PMS 63 (39 on ingest/routes recheck) |
| Playwright | Post-merge 13/16 → triage fixture fix → **16/16** |
| Private `backup-gh` sync | **GO** — unlinked private repos; offline bundles refreshed |
| Deploy / migrate / activate | **NO-GO** |
| CP-SEC-01 manager smoke | **Documented complete** (not integration deploy authorization) |
| Next release-planning checkpoint | **GO** (planning only) |
