# CP-A05.32 — Live PMS production impact & release safety assessment

**Date:** 2026-11-25  
**Mode:** Assessment only. No production deploy, migration, flag flip, push, merge, PR, or Vercel env change.  
**Evidence classes:** **VERIFIED** (inspected in this pass) · **ASSUMED** (inferred from code/docs) · **UNVERIFIED** (hosted access missing or not re-probed)

---

## 1. Verified production and candidate SHAs

| Surface | Source | SHA | Evidence |
| --- | --- | --- | --- |
| PMS production (Vercel `target=production`, READY) | `mcs-pms` / `main` | `97ea21f30854650363f0bb8ee2eddf3439556e71` | **VERIFIED** — Vercel deployment meta + GitHub Environments `Production – mcs-pms` |
| PMS `origin/main` | git fetch | `97ea21f…` | **VERIFIED** — matches production tip |
| PMS candidate (32 assessment tip) | `feat/cp-a05-26-website-pricing-reconcile` | `f4db80c6ce9612a1efd69595e6f5d90c3c1da2b4` | **VERIFIED** at CP-A05.32 |
| PMS candidate (33 hardened tip) | same branch | `7120d3479ec96063745ff9f1a8fc0637c410f4f9` | **VERIFIED** — includes CP-A05.33 compatibility fix + tests |
| Website production | Vercel READY | `cf35d311be57072b497342f7db52fefe90a5b329` | **VERIFIED** |
| Website `origin/main` | git fetch | `cf35d311…` | **VERIFIED** |
| Website candidate | `docs/cp-a05-30-staging-preflight` | `d7b74f3983af026206501d4fb2907ad561635d4a` | **VERIFIED** — tip matches prior 31E backup intent |

**Baseline note:** Recorded PMS production baseline `97ea21f` is still current (**VERIFIED**). Do not treat older SHAs as live.

### Apply cleanliness

| Repo | Onto current `origin/main` | Finding |
| --- | --- | --- |
| PMS | Clean fast-forward of 9 commits | **VERIFIED** — `merge-tree` shows no conflicts |
| Website | **Not** clean | **VERIFIED** — `git merge --no-commit` onto `origin/main` conflicts in `src/components/booking/enquiry-modal.tsx` and `src/routes/properties/$slug.tsx`. Trees of polish commits `cf35d311` and `37df1cf` match, but histories diverged (`origin/main` has merge `bd3e079`; candidate is 40 commits / 2 commits left-right). |

**Website functionality vs PMS deploy:** Guest booking at `legacy,legacy` does **not** require PMS candidate deploy. Staff PMS quotation and listing-map/occupancy sync **do** require a compatible PMS tip + secrets (**VERIFIED** from `src/lib/pms.ts`, `src/lib/pms-stay-quote-access.ts`).

---

## 2. Change inventory (PMS `origin/main...f4db80c`)

**Stat:** 41 files, +6079 / −187.

### New / expanded HTTP (always registered; no website feature flag)

| Path | Role | Auth |
| --- | --- | --- |
| `app/api/website/quotes/route.ts` | Signed stay quote (read) | Bearer `WEBSITE_SYNC_SECRET` |
| `app/api/website/enquiries/route.ts` | Ingest enquiry (mutate) | Bearer |
| `app/api/website/enquiries/confirm\|decline\|cancel\|dates/route.ts` | Lifecycle (mutate) | Bearer |
| `app/api/website/enquiries/status/route.ts` | Status (read) | Bearer |

Authorize helper: `lib/website/authorize.ts` — shared-secret Bearer + `timingSafeEqual`; **not** body HMAC. Missing/short secret → `false` → **401**.

### Core libraries

- `lib/website/quote-stay.ts`, `accepted-stay-quote.ts`, `quote-fingerprint.ts` — category rates, HMAC fingerprint, 15m TTL
- `lib/website/ingest-enquiry.ts` — accepted-quote ingest, allocation, occupancy push hooks
- `lib/pricing/website-stay-rate-basis.ts`, `getCategoryRates` in `lib/pricing/room-rates.ts` (website callers only)
- `lib/reservations/state-machine.ts` — **every** `transitionReservation` now sends `p_room_id: input.roomId ?? null`
- `lib/reservations/lifecycle.ts` — additive `noShowHoldBlocksOccupancy` (website occupancy use)

### Migrations (candidate only; not on `origin/main`)

| File | Nature |
| --- | --- |
| `supabase/migrations/20261022000000_website_listing_map_category.sql` | Additive column + composite UNIQUE/FKs on maps/rooms/categories |
| `supabase/migrations/20261112000000_website_enquiry_unallocated.sql` | Additive `reservations.website_property_id` |
| `supabase/migrations/20261112000001_allocate_room_on_transition.sql` | **DROP FUNCTION** then recreate `transition_reservation_status(..., p_room_id)` |
| `supabase/migrations/20261112000002_transition_room_hotel_guard.sql` | `CREATE OR REPLACE` + hotel/room guard |

`100_annual_rates.sql` is **not** in this delta. Docs state it is already on the production pricing baseline — **do not reapply blindly** (`docs/proposals/CP-A05.26_MIGRATIONS.md`).

### Website candidate (high level)

Large integration surface vs production tree: gated pricing (`src/lib/website-pricing-policy.ts` defaults `legacy`), PMS client (`src/lib/pms.ts`), inbound `src/routes/api/pms/listing-maps.ts` + occupancy, many additive Supabase migrations including `20261124120000_annual_rate_compatibility.sql` (**not** hosted-applied per CP-A05.27 / 30 preflight).

---

## 3. PMS operational impact matrix

| Area | Classification | Notes / refs |
| --- | --- | --- |
| Receptionist-created reservations | **Unchanged** (app) / **Potentially disruptive** if code ships without RPC migration | No diff in stay/reservation actions. Branch always RPCs `p_room_id` (`state-machine.ts:150`); main types lack that arg — PostgREST mismatch risk **VERIFIED** in types/diff |
| Reservation edits / cancellations / status transitions | Same as above | All `transitionReservation` callers inherit `p_room_id` |
| Nightly / weekly / monthly / annual pricing (front desk) | **Unchanged** | Annual already on prod baseline; `getCategoryRates` website-only |
| Category-authoritative standard rates | **Changed but backward-compatible** for staff | New website quote path reads category defaults; staff rate UI not rewritten in delta |
| Manager/owner discounts | **Unchanged** | No invoice/discount files in delta |
| Availability / overlapping reservations | **Changed but backward-compatible** (intended) | GiST / double-booking preserved in migration comments; website occupancy helpers expanded — tests `website-occupancy-blocks.test.ts` |
| Payments / invoices / financial snapshots | **Unchanged** | No payment/invoice files in `origin/main...HEAD` |
| Guest records / historical bookings | **Unchanged** for existing rows | New nullable `website_property_id`; no rewrite of history |
| Tenant / hotel isolation | **Changed but backward-compatible** | Map→hotel checks; RPC `HOTEL_MISMATCH`; composite FKs |
| Auth / RBAC (staff) | **Unchanged** | Website routes use sync secret + service role, not staff JWT |
| Existing integrations / cron / admin | **Changed but backward-compatible** if sync env unset; **Potentially disruptive** if sync env set | `vercel.json` website-occupancy cron **already on main**; candidate enhances push/listing maps |
| Website listing-map admin panel | **Changed but backward-compatible** | `app/actions/website-listing-maps.ts` can push maps/occupancy when configured |

Supporting tests (local, this pass): PMS vitest **121** passed across website quote/security/ingest/routes/occupancy/listing/migrations suites; website node tests **20/20** on legacy gates + quote fingerprint.

---

## 4. Database migration & schema compatibility

### Order (exact)

1. `20261022000000_website_listing_map_category.sql`  
2. `20261112000000_website_enquiry_unallocated.sql`  
3. `20261112000001_allocate_room_on_transition.sql`  
4. `20261112000002_transition_room_hotel_guard.sql`  

Do **not** use `supabase db push` against production (would attempt unrelated `063`–`099` history rewrite — **VERIFIED** warning in `docs/GO-LIVE.md` / `docs/RECOVERY.md`).

### Additive vs destructive

- Columns / indexes: **additive**, nullable.  
- Composite `UNIQUE (id, hotel_id)` on `room_categories` / `rooms`: **can fail** if duplicates exist — **UNVERIFIED** on production data.  
- `DROP FUNCTION` + recreate: short exclusive lock on RPC; **not** a table rewrite; **irreversible** without restoring prior function body from backup/SQL.  
- No RLS policy changes in these four files.

### Hosted schema comparison

| Check | Status |
| --- | --- |
| Live `information_schema` / `pg_proc` for `transition_reservation_status` arity | **UNVERIFIED** — no authorized DB session / Management API token in this environment |
| `supabase_migrations` history vs repo | **UNVERIFIED** live; prior recovery notes document **schema drift** (67 recorded versions ≠ numbered `063`–`099` files) |
| Migration `100` annual on production | **ASSUMED** from release docs + current app behavior; re-confirm before any annual SQL |
| Whether `website_listing_maps` / `080_*` already present | **ASSUMED** present (cron + specs on main); column `room_category_id` **UNVERIFIED** |
| Website hosted: `annual_rate` on listing prices | **ASSUMED** absent (CP-A05.30 preflight); re-verify before website annual code |

**Rollback:** Redeploy previous app tip rolls back application code. Function/constraint migrations need **forward repair** (replace prior function; drop new constraints carefully). Do **not** delete reservations, invoices, charges, or payments to “undo” a release.

---

## 5. Dormant integration endpoints & security

### PMS while website stays `legacy,legacy`

Website flags **do not** gate PMS `/api/website/*` (**VERIFIED** — no flag checks on routes).

| Condition | Behavior |
| --- | --- |
| `WEBSITE_SYNC_SECRET` unset or &lt;16 chars | Inbound **401**; quote signing / accepted ingest **UNCONFIGURED**; outbound push skips (**VERIFIED** `lib/env.ts`, `authorize.ts`, push helpers) |
| Secret set | Quotes, enquiry create/confirm/cancel/dates **immediately reachable** with Bearer secret — can **create/modify** reservations without any website flag flip (**VERIFIED**) |
| Cron `/api/cron/website-occupancy` | Already scheduled on production main; still no-ops when sync URL/secret missing |

**Production env var presence:** **UNVERIFIED** — Vercel API returned `forbidden` for `projectEnvVars` list in this session.

**Verdict for “dormant PMS code alone”:** **NO-GO** until (1) migrations applied in lockstep with code, and (2) production sync env confirmed fail-closed **or** treated as intentional activation. Missing either → cannot claim dormant safety.

### Website dormant (`legacy,legacy` code defaults)

- Guest quote/list paths stay legacy when `website_pricing_settings` is `legacy,legacy` (**VERIFIED** unit tests + `website-pricing-policy.ts`).  
- Staff audience can still request PMS quotes when admin-verified (**VERIFIED** `pms-stay-quote-access.ts`) — that **calls live PMS** if secrets/origin configured.  
- Inbound `POST /api/pms/listing-maps` and occupancy mutate website DB when `PMS_SYNC_SECRET` present (**VERIFIED** `pms-authorize.ts`).  
- Candidate **cannot** be merged onto current production main without conflict resolution (**VERIFIED**).  
- Hosted website migrations for annual / quote identity **not** fully applied (**ASSUMED** from prior checkpoints) → code-before-migration risk.

---

## 6. Financial-data & reservation-integrity risks

Concrete paths (not generic warnings):

1. **Code-before-migration on PMS:** all staff status transitions fail RPC → operational outage (**VERIFIED** signature mismatch).  
2. **Sync secret present + website or attacker with secret:** forged Bearer creates inquiries / confirms rooms without dual-gate (**VERIFIED** auth model). Prefer rotating secret; monitor `/api/website/enquiries*`.  
3. **Quote tampering:** fingerprint HMAC binds property/hotel/category/dates/rates; expiry 15m — covered by `tests/website-quote-security.test.ts` / website fingerprint tests. Replay after expiry should fail (**VERIFIED** tests).  
4. **Duplicate ingest:** `website_enquiry_id` uniqueness / reuse path in ingest (**VERIFIED** tests).  
5. **Overlap:** confirmation still subject to `reservations_no_double_booking` / `ROOM_CONFLICT` (**ASSUMED** from migration comments + ingest tests; **UNVERIFIED** on prod data).  
6. **Historical money:** candidate does not rewrite invoice/payment tables (**VERIFIED** file inventory). Never delete financial rows as rollback.  
7. **Secrets in browser:** sync secrets are server env only in reviewed paths (**ASSUMED**); do not add `VITE_*` / `NEXT_PUBLIC_*` for sync secrets.

`/api/ready` on production currently returns `{"status":"not_ready"}` while `/api/health` is `ok` (**VERIFIED**). Treat as existing readiness debt (env/Sentry/schema per GO-LIVE), not introduced by this branch — still a **stop condition** before any production cutover smoke.

---

## 7. Required deployment order & rollback

Lowest-risk sequence with **separately authorized** gates:

| Gate | Action | Stop / measure |
| --- | --- | --- |
| **0** | Re-verify prod SHAs, `/api/health`, `/api/ready`, sync env **names** (not values) in Vercel UI, and DB function signature via read-only SQL | Stop if SHA drifted, ready unexplained, or env unknown |
| **1** | Additive PMS migrations 1→4 in a single maintenance window; **skip** reapplying `100` | Stop on UNIQUE/FK failure; confirm `transition_reservation_status` accepts `p_room_id` null |
| **2** | Deploy PMS candidate **only after** Gate 1 (or atomic with it). Prefer sync secret **unset** for true dormancy | Smoke: staff create → confirm → cancel reservation; no RPC errors; `/api/website/*` → 401 without secret |
| **3** | Reconcile website branch onto `origin/main` (resolve conflicts) in a **new** commit; apply required website migrations on a staging DB first | Stop if conflict resolution changes booking UX unexpectedly |
| **4** | Dormant website deploy only after website schema matches code; keep `website_pricing_settings` = `legacy,legacy` | Guest listing/enquiry prices unchanged; staff quote still gated |
| **5** | Controlled activation: set shared secrets, listing maps, then dual-gate `pms,pms` | Monitor enquiry create rate, confirm failures, occupancy push errors |
| **6** | Rollback plan | App: redeploy `97ea21f` (PMS) / `cf35d311` (website). DB: forward-repair function/constraints — **do not** delete reservations/invoices |

**Dependency:** Migration-before-or-with PMS code is mandatory. Code-before-migration is **NO-GO**. Website flags do not substitute for PMS auth/env controls.

---

## 8. Focused test results (this pass)

| Suite | Result |
| --- | --- |
| PMS vitest website quote/security/ingest/routes/occupancy/listing/migrations | **121 passed** (10 files) |
| Website node `--experimental-strip-types` legacy gates + quote tests | **20 passed** |
| Full Playwright CP-A05.31B | **Not re-run** (per scope) |
| PMS `tsc --noEmit` | Pre-existing errors in unrelated tests/scripts; not used as release blocker here |

---

## 9. Explicit GO / NO-GO

| Decision | Verdict | Basis |
| --- | --- | --- |
| Database migration readiness (production) | **NO-GO** | Schema/history live compare **UNVERIFIED**; composite UNIQUE risk; do not `db push`; annual `100` must not be reapplied blindly |
| Dormant PMS deployment | **Conditional GO** (revised CP-A05.33) | Staff RPC payload no longer sends `p_room_id` unless website allocates (**VERIFIED** locally). Still requires: sync secret fail-closed on prod (**UNVERIFIED** env), no production readiness claim from local tests alone, and website allocate path still needs migrations before use |
| Dormant website deployment | **NO-GO** | Merge conflicts onto current `origin/main` (**VERIFIED**); hosted annual/quote migrations incomplete (**ASSUMED**); inbound PMS routes live with secret |
| Booking integration activation (`pms,pms` + sync secrets) | **NO-GO** | Depends on prior gates; no staging hosted proof beyond local 31B |

See **§11 CP-A05.33 amendment** for the reservation-transition hardening that revised dormant PMS from NO-GO. This document is still **not** a production deploy authorization.

---

## 10. Gaps & assumptions

- Vercel env listing: permission denied → sync secret presence **UNVERIFIED**.  
- Production Postgres: no access token → function arity / constraint readiness **UNVERIFIED**.  
- Recovery docs’ migration drift may still apply — treat hosted history as non-identical to repo file list.  
- Local 31B Playwright success is **not** production compatibility proof.

---

## 11. CP-A05.33 amendment — reservation transition compatibility (2026-11-25)

**Root cause (32):** Candidate `state-machine` always passed `p_room_id` (including `null`) to `transition_reservation_status`. Production baseline signature (migration `078`, mirrored on `origin/main` types) has **no** `p_room_id`. PostgREST rejects unknown named parameters → risk of **all** staff transitions failing if code shipped before allocate-on-transition migrations.

**Fix (33):** `buildTransitionReservationRpcArgs` (`lib/reservations/transition-rpc-args.ts`) includes `p_room_id` **only** when a non-empty room id is supplied (website inquiry→confirmed allocation). Staff create/edit/confirm/cancel omit the key → baseline-compatible. Website confirm still passes `roomId` after migrations `20261112000001`/`0002`.

| Commit | SHA |
| --- | --- |
| `fix(reservations): omit p_room_id unless website allocates a room` | `8dfa92564f2f3bb2ceb927272f198d9503d3342c` |
| `test(reservations): cover baseline and migrated transition RPC shapes` | `7120d3479ec96063745ff9f1a8fc0637c410f4f9` |

**Local evidence (not production readiness):**

| Check | Result |
| --- | --- |
| Unit: RPC arg builder + state-machine mock + authorize fail-closed + website ingest/routes | **47 passed** |
| Disposable SQL `a0533_rpc`: baseline staff OK; baseline+`p_room_id` errors; migrated staff OK; website allocate OK; cross-hotel `INVALID_ROOM` | **ALL passed** (`scripts/cp-a05-33-transition-rpc-compat.sh`) |

**Compatibility verdict for existing PMS reservation workflows:** With tip `7120d34`, staff transitions are **backward-compatible with the baseline RPC signature** (**VERIFIED** locally). Website room allocation at confirm still **requires** the four additive migrations before that path can succeed.

**Remaining migration requirements (unchanged):** `20261022000000`, `20261112000000`, `20261112000001`, `20261112000002`. Do not reapply `100`. Do not `supabase db push`. Hosted apply still **NO-GO** until read-only schema verification.

**Fail-closed sync:** Missing/short `WEBSITE_SYNC_SECRET` → `authorizeWebsiteSync` false → **401** (**VERIFIED** unit tests). Production secret presence still **UNVERIFIED**.

**Revised dormant PMS recommendation:** **Conditional GO** for a future separately authorized dormant deploy of tip `7120d34+` **onto current production code**, only if operators confirm sync env is unset/fail-closed and accept that website allocate confirm remains migration-gated. Still **NO-GO** for booking activation and website dormant deploy.

---

## 12. CP-A05.34 — Read-only production compatibility audit (2026-11-25)

**Mode:** Read-only. No deploy, migration, push, PR, flag flip, or credential export.  
**Denied routes not retried:** Vercel `projectEnvVars` list (previously `forbidden`). No new authorization for env listing.  
**Live Postgres:** No Supabase access token / local production `.env` in this environment → live function/column inspection **UNVERIFIED**.

### 12.1 Production SHA and database target

| Item | Value | Class |
| --- | --- | --- |
| Production app SHA (Vercel READY) | `97ea21f30854650363f0bb8ee2eddf3439556e71` (`main`) | **VERIFIED** |
| Candidate tip | `7120d3479ec96063745ff9f1a8fc0637c410f4f9` (11 commits ahead of `origin/main`) | **VERIFIED** |
| DB host (from production CSP `connect-src`) | `mripcuamgpenktfexhmp.supabase.co` | **VERIFIED** (hostname only) |
| Linked project-ref (local supabase temp) | `mripcuamgpenktfexhmp` | **VERIFIED** matches CSP |

### 12.2 Health / readiness

| Endpoint | Result | Class |
| --- | --- | --- |
| `GET /api/health` | `200` `{"status":"ok",...}` | **VERIFIED** |
| `GET /api/ready` | `503` `{"status":"not_ready"}` | **VERIFIED** |

`/api/ready` can fail on core/prod env validation (incl. Sentry DSNs), DB reachability, or `app_schema_revision() !== '099'`. Response body does not identify which. **Cause UNVERIFIED** without log access. `WEBSITE_SYNC_SECRET` is **not** part of `validateProductionEnv` (code inspection).

### 12.3 Live RPC / schema

| Check | Result |
| --- | --- |
| Live `transition_reservation_status` arity / `p_room_id` | **UNVERIFIED** (no live DB session) |
| Live `website_listing_maps.room_category_id` | **UNVERIFIED** |
| Live `reservations.website_property_id` | **UNVERIFIED** |
| Live migration history vs repo `20261022*` / `20261112*` | **UNVERIFIED** |

**Historical snapshot only** (local Docker restore `127.0.0.1:55435`, CP-A05.21.6 logical export `cpa05216-20261123T085038Z` — **not** live production; may include post-restore local edits such as annual rates):

| Object | Snapshot observation |
| --- | --- |
| `transition_reservation_status` | Args through `p_expected_from text` — **no** `p_room_id` |
| `website_listing_maps` | Present; columns include `hotel_id`, `room_id`, `website_property_id`, … — **no** `room_category_id` |
| `reservations.website_property_id` | **Absent** |
| `room_categories.default_annual_rate` | Present on this snapshot volume (**ASSUMED** local `100` apply per RECOVERY notes; not proof of current live) |

Treat snapshot as supporting **baseline-shaped** expectation, not as current hosted truth.

### 12.4 Integration secrets (names / presence / scope)

| Variable | Production presence | Scope | Class |
| --- | --- | --- | --- |
| `WEBSITE_SYNC_SECRET` | Unknown | Unknown | **UNVERIFIED** — Vercel env list not retried |
| `WEBSITE_APP_URL` | Unknown | Unknown | **UNVERIFIED** |

Black-box: existing production routes `POST /api/website/enquiries`, `/confirm`, `/decline` return **401** `Unauthorized` without a valid Bearer (**VERIFIED**). That matches fail-closed for missing **or** wrong secret; it does **not** prove the secret is unset.

### 12.5 Endpoint surface: production vs candidate

| Route | On prod `97ea21f` | Probe without auth | On candidate `7120d34` |
| --- | --- | --- | --- |
| `POST /api/website/enquiries` | Yes | **401** | Yes |
| `POST /api/website/enquiries/confirm` | Yes | **401** | Yes |
| `POST /api/website/enquiries/decline` | Yes | **401** | Yes |
| `POST /api/website/quotes` | No (HTML app shell) | n/a | Yes (new) |
| `POST /api/website/enquiries/status\|cancel\|dates` | No (HTML app shell) | n/a | Yes (new) |

Local unit evidence: absent/short secret → `authorizeWebsiteSync` false (**VERIFIED** in CP-A05.33). Production configuration of that secret: **UNVERIFIED**.

### 12.6 Schema compatibility matrix (candidate `7120d34` vs known evidence)

| Feature / change | Needs hosted migration? | Safe against baseline RPC (no `p_room_id`)? | Notes |
| --- | --- | --- | --- |
| Staff reservation transitions | No | **Yes** (app omits `p_room_id`) | Live signature still **UNVERIFIED**; code+local tests support baseline |
| Existing website enquiry/confirm/decline handlers | No for baseline path | **Yes** if confirm does not send allocate `roomId` without migrated RPC | Confirm **with** allocation needs `0001`/`0002` |
| Quotes + annual category rates | Prefer maps+category columns for full path | Read path | New route; auth fail-closed if secret absent |
| Listing map `room_category_id` / composite FKs | **Yes** `20261022000000` | N/A (schema) | Snapshot lacked column |
| `reservations.website_property_id` | **Yes** `20261112000000` | N/A | Snapshot lacked column |
| Allocate room on transition + hotel guard | **Yes** `20261112000001`–`0002` | Staff OK without; allocate needs them | Do not reapply `100` |
| Payments / invoices / discounts | No delta dependency | **Unchanged** | |

### 12.7 What can deploy vs what still needs migration

**Application-only (dormant) — Conditional, separately authorized:** tip `7120d34` onto current production **code**, assuming operators accept:

1. Live RPC still baseline-shaped or at least accepts calls that omit `p_room_id` (**live UNVERIFIED**; snapshot + 33 tests support).  
2. Sync secret either unset (inbound 401) or treated as intentional activation risk for **new** routes once deployed.  
3. `/api/ready` already `not_ready` — fix or accept outside this gate; do not use ready=200 as a release prerequisite without diagnosing cause.  
4. Website allocate-on-confirm and category listing features remain **off** until migrations.

**Still requires migration before use:** `20261022000000`, `20261112000000`, `20261112000001`, `20261112000002`. Hosted migration readiness remains **NO-GO**.

### 12.8 Explicit GO / NO-GO after this audit

| Decision | Verdict |
| --- | --- |
| Live schema verified for release | **NO-GO** / incomplete — live DB **UNVERIFIED** |
| DB migration apply | **NO-GO** |
| Dormant PMS deployment (`7120d34`) | **Conditional GO** — staff RPC compatibility locally proven; live signature & sync-env presence still **UNVERIFIED**; new endpoints appear after deploy; not a production authorization |
| Booking integration activation | **NO-GO** |

This section does **not** authorize any deploy.

---

## 13. CP-A05.35 — Owner-assisted evidence pack (2026-11-25)

No new hosted facts were established in this checkpoint. Remaining blockers (live RPC signature, website columns, `WEBSITE_SYNC_*` presence/scope, `/api/ready` cause) stay **UNVERIFIED** until the owner completes the read-only pack:

→ [`CP-A05.35_OWNER_EVIDENCE_PACK.md`](./CP-A05.35_OWNER_EVIDENCE_PACK.md)

Do **not** treat that pack as a deploy authorization. Update §12 checklist cells only after owner evidence is returned.

---

## 14. CP-SEC-01 — Production transition RPC privilege lockdown (2026-11-25)

Independent of website activation. Owner applied `20261125100000_transition_rpc_execute_lockdown.sql` (commit `ebd4996d9c609498c75f91b491b056bc3f6a19fa`) on `mripcuamgpenktfexhmp`.

**Catalog-verified:** `anon`/`authenticated` EXECUTE **false**; `service_role` **true**; baseline 12-arg signature retained.  
**Initial staff smoke:** manager reservation status transition **passed** (persistence after refresh). Not full PMS regression.  
Incident record: PMS `docs/proposals/CP-SEC-01_TRANSITION_RPC_LOCKDOWN.md` §9–§10.

---

## Cross-links

- Checkpoints index: [`../CHECKPOINTS.md`](../CHECKPOINTS.md)  
- Staging/release runbook: [`CP-A05.30_STAGING_RUNBOOK.md`](./CP-A05.30_STAGING_RUNBOOK.md)  
- Owner evidence pack: [`CP-A05.35_OWNER_EVIDENCE_PACK.md`](./CP-A05.35_OWNER_EVIDENCE_PACK.md)  
- PMS migration proposal: PMS repo `docs/proposals/CP-A05.26_MIGRATIONS.md`
