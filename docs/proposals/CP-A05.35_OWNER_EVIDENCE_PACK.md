# CP-A05.35 — Owner-assisted production readiness evidence pack

**Date:** 2026-11-25  
**Mode:** Owner completes **read-only** checks. Agents must not retry forbidden Vercel/DB CLI routes.  
**Production app SHA (last verified):** `97ea21f30854650363f0bb8ee2eddf3439556e71`  
**PMS candidate:** `7120d3479ec96063745ff9f1a8fc0637c410f4f9`  
**Supabase project ref (hostname only):** `mripcuamgpenktfexhmp`

This pack does **not** authorize deploy, migrate, push, PR, or flag flips. Paste results back into the checklist; leave secrets and guest data out of chat.

---

## A — Read-only SQL (Supabase SQL Editor)

Run in the **production** project SQL Editor as a role that can read catalogs (dashboard SQL is fine).  
**Do not** `SELECT` from `reservations`, `guests`, `payment_records`, `invoices`, or other guest/financial tables beyond the column-existence probes below (those use `information_schema` only).

### A1. `transition_reservation_status` overloads and argument names

```sql
-- All overloads + identity args + defaults (no row data)
SELECT
  p.oid,
  pg_get_function_identity_arguments(p.oid) AS identity_args,
  pg_get_function_arguments(p.oid) AS args_with_defaults,
  p.pronargs AS arg_count
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'transition_reservation_status'
ORDER BY p.oid;
```

```sql
-- Named parameters per overload (includes whether p_room_id exists)
SELECT
  p.oid,
  t.ordinality AS position,
  CASE
    WHEN p.proargnames IS NULL THEN NULL
    ELSE p.proargnames[t.ordinality]
  END AS param_name,
  format_type(t.type_oid, NULL) AS param_type
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
CROSS JOIN LATERAL unnest(p.proargtypes::oid[]) WITH ORDINALITY AS t(type_oid, ordinality)
WHERE n.nspname = 'public'
  AND p.proname = 'transition_reservation_status'
ORDER BY p.oid, t.ordinality;
```

**How to score**

| Observation | Meaning |
| --- | --- |
| Args end at `p_expected_from`; **no** `p_room_id` | Baseline signature — matches dormant candidate staff path (`7120d34` omits `p_room_id`) |
| Args include trailing `p_room_id uuid` (optional/default null) | Migrated allocate-on-transition signature already present |
| Multiple overloads | Note both; PostgREST must resolve unambiguously |

### A2. Website listing / category / enquiry schema presence

```sql
-- Tables / columns required by integration (catalog only)
SELECT
  c.table_name,
  c.column_name,
  c.data_type,
  c.is_nullable
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND (
    (c.table_name = 'website_listing_maps'
      AND c.column_name IN (
        'id', 'hotel_id', 'room_id', 'room_category_id',
        'website_property_id', 'website_slug', 'is_active'
      ))
    OR (c.table_name = 'reservations'
      AND c.column_name IN (
        'website_enquiry_id', 'website_property_id'
      ))
    OR (c.table_name = 'room_categories'
      AND c.column_name IN (
        'id', 'hotel_id',
        'default_nightly_rate', 'default_weekly_rate',
        'default_monthly_rate', 'default_annual_rate'
      ))
  )
ORDER BY c.table_name, c.column_name;
```

```sql
-- Boolean presence matrix (safe one-row summary)
SELECT
  EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'website_listing_maps'
  ) AS has_website_listing_maps,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'website_listing_maps'
      AND column_name = 'room_category_id'
  ) AS has_map_room_category_id,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'reservations'
      AND column_name = 'website_enquiry_id'
  ) AS has_reservation_website_enquiry_id,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'reservations'
      AND column_name = 'website_property_id'
  ) AS has_reservation_website_property_id,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'room_categories'
      AND column_name = 'default_annual_rate'
  ) AS has_category_annual_rate,
  EXISTS (
    SELECT 1 FROM information_schema.routines
    WHERE routine_schema = 'public' AND routine_name = 'app_schema_revision'
  ) AS has_app_schema_revision;
```

```sql
-- Composite uniqueness helpers expected by migration 20261022000000
SELECT c.conname, pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
JOIN pg_class t ON t.oid = c.conrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname IN ('room_categories', 'rooms', 'website_listing_maps')
  AND c.contype IN ('u', 'f')
  AND (
    c.conname ILIKE '%hotel%'
    OR c.conname ILIKE '%category%'
    OR c.conname ILIKE '%website_listing%'
  )
ORDER BY t.relname, c.conname;
```

### A3. Relevant RPC privileges (execute grants only)

```sql
SELECT
  p.proname,
  pg_get_function_identity_arguments(p.oid) AS identity_args,
  r.rolname AS grantee,
  has_function_privilege(r.oid, p.oid, 'EXECUTE') AS can_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
CROSS JOIN LATERAL (
  SELECT oid, rolname FROM pg_roles
  WHERE rolname IN ('anon', 'authenticated', 'service_role', 'postgres')
) r
WHERE n.nspname = 'public'
  AND p.proname IN (
    'transition_reservation_status',
    'app_schema_revision'
  )
ORDER BY p.proname, identity_args, r.rolname;
```

**Expected pattern (from repo migrations):** `service_role` EXECUTE on both; `anon` / `authenticated` typically **without** EXECUTE on `transition_reservation_status`. Record actual grants; do not change them in this checkpoint.

### A4. Optional — schema revision value (scalar RPC only)

```sql
-- Returns a text revision label only (e.g. '099'). No guest data.
SELECT public.app_schema_revision() AS schema_revision;
```

### A5. Optional — migration version names only

```sql
-- Version strings only; no data rows
SELECT version
FROM supabase_migrations.schema_migrations
WHERE version::text LIKE '080%'
   OR version::text LIKE '098%'
   OR version::text LIKE '099%'
   OR version::text LIKE '100%'
   OR version::text LIKE '20261022%'
   OR version::text LIKE '20261112%'
ORDER BY version;
```

If `supabase_migrations.schema_migrations` is missing or empty, mark **UNKNOWN** and rely on A1–A3.

---

## B — Vercel dashboard checklist (names and scope only)

Project: **mcs-pms** (Production – mcs-pms).  
**Do not** open, copy, rotate, screenshot values, or paste secrets into chat.

1. Open [Vercel Dashboard](https://vercel.com) → team → project **mcs-pms** → **Settings** → **Environment Variables**.
2. For each name below, record **Present?** and which scopes are checked (**Production** / **Preview** / **Development**). Do not reveal values.

| Variable | Present? (Y/N/UNKNOWN) | Production | Preview | Development | Notes |
| --- | --- | --- | --- | --- | --- |
| `WEBSITE_SYNC_SECRET` | | ☐ | ☐ | ☐ | Length ≥ 16 required for sync to enable; absent/short = inbound 401 |
| `WEBSITE_APP_URL` | | ☐ | ☐ | ☐ | Outbound occupancy/listing push target |

3. Confirm you did **not** change any variable, redeploy, or copy a value.
4. Optional (non-secret): note whether `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` are present on **Production** (names only) — useful for `/api/ready` diagnosis; still do not paste values.

**Dormant intent:** For a true dormant deploy, prefer `WEBSITE_SYNC_SECRET` and `WEBSITE_APP_URL` **absent** on Production (or secret shorter than 16). If either is present, treat new candidate routes as potentially reachable once deployed — still not an activation approval.

---

## C — `/api/ready` 503 diagnosis (non-sensitive)

Public probes (already known from CP-A05.34):

- `GET https://mcs-pms.vercel.app/api/health` → expect `200` `status: ok`
- `GET https://mcs-pms.vercel.app/api/ready` → currently `503` `status: not_ready`

JSON body does **not** name the failure. Use **Vercel → mcs-pms → Deployments → current Production → Runtime Logs** (or Logs tab) filtered around a fresh request to `/api/ready`.

Search for these **log prefixes only** (copy the log line text; redact URLs with keys if any appear):

| Log prefix | Likely cause |
| --- | --- |
| `[ready] Missing core env:` | Missing `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or `NEXT_PUBLIC_APP_URL` |
| `[ready] Production env validation failed:` | MFA/guest/cron secrets, notification provider, Paystack-when-enabled, **or Sentry DSNs** (`SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN`) |
| `[ready] Database check failed:` | Supabase query error on `hotels` |
| `[ready] Schema revision` | `app_schema_revision()` missing or not equal to **`099`** |
| `[ready] Database unreachable:` | Connection/exception |

Also note from SQL A4: if `app_schema_revision()` ≠ `099`, ready will stay 503 even when env is complete.

`WEBSITE_SYNC_SECRET` / `WEBSITE_APP_URL` are **not** checked by `/api/ready`.

---

## D — Baseline compatibility vs activation migrations

| Capability | Needs hosted migration? | Compatible with baseline RPC (no `p_room_id`)? |
| --- | --- | --- |
| Staff create / edit / confirm / cancel (candidate `7120d34`) | No | **Yes** — app omits `p_room_id` unless allocating |
| Existing prod website enquiry / confirm / decline routes | No (already on `97ea21f`) | Yes for non-allocate paths |
| New quotes / status / cancel / dates routes | No for route registration | Auth fail-closed if sync secret absent |
| Category listing maps (`room_category_id` + composite FKs) | **Yes** `20261022000000_website_listing_map_category.sql` | Schema |
| Unallocated enquiry `reservations.website_property_id` | **Yes** `20261112000000_website_enquiry_unallocated.sql` | Schema |
| Allocate room in same transition + hotel guard | **Yes** `20261112000001` + `20261112000002` | Required before website confirm **with** `roomId` |
| Annual category rates column | **ASSUMED** already on prod pricing baseline (`100`); **confirm via A2** — do **not** reapply blindly | Pricing |

**Booking integration activation** (`pms,pms` + sync secrets + maps) remains a **separate** gate after migrations and evidence PASS.

---

## E — Evidence checklist (owner completes)

Fill **PASS** / **FAIL** / **UNKNOWN**. Attach SQL result screenshots or pasted **catalog** rows only (no secrets, no guest rows).

### Identity

| # | Check | Result | Evidence note |
| --- | --- | --- | --- |
| E1 | Production deployment commit is still `97ea21f…` | | Vercel deployment meta |
| E2 | Candidate under review is `7120d34…` | | Local/git tip |

### Schema / RPC

| # | Check | Result | Evidence note |
| --- | --- | --- | --- |
| E3 | A1 shows baseline **or** migrated `transition_reservation_status` (record which) | | Paste identity_args |
| E4 | If baseline: **no** `p_room_id` in any overload | | |
| E5 | If migrated: `p_room_id` present; staff calls without it still valid (default null) | | |
| E6 | `website_listing_maps` exists | | A2 |
| E7 | `website_listing_maps.room_category_id` present? | | Y = migrated map; N = still needs `20261022000000` |
| E8 | `reservations.website_enquiry_id` present? | | |
| E9 | `reservations.website_property_id` present? | | Y = `0000` applied; N = still required for unallocated path |
| E10 | `room_categories.default_annual_rate` present? | | Confirms annual column; do not reapply `100` if Y |
| E11 | `app_schema_revision()` value | | Expect `099` for ready=200 |
| E12 | `service_role` can EXECUTE transition + revision RPCs | | A3 |

### Env (names/scope only)

| # | Check | Result | Evidence note |
| --- | --- | --- | --- |
| E13 | `WEBSITE_SYNC_SECRET` present on Production? | | Y/N only |
| E14 | `WEBSITE_APP_URL` present on Production? | | Y/N only |
| E15 | Preview/Development scopes noted (no values) | | |

### Readiness

| # | Check | Result | Evidence note |
| --- | --- | --- | --- |
| E16 | `GET /api/health` → 200 | | |
| E17 | `GET /api/ready` status code + body | | |
| E18 | Matching `[ready] …` log line captured (redacted) | | Explains 503 if still failing |

### Owner attestation

| # | Check | Result |
| --- | --- | --- |
| E19 | No production writes, migrations, deploys, or env edits during this pack | |
| E20 | No secret values or guest/financial rows shared | |

---

## F — Remaining release gates (unchanged without hosted evidence)

| Gate | Status until checklist filled |
| --- | --- |
| Live schema / RPC verified | **Blocked** on E3–E12 |
| Production DB migration apply | **NO-GO** (separate authorization; never `supabase db push`) |
| Dormant PMS deploy (`7120d34`) | **Conditional** only after E3–E4 (or E5) + E13–E14 understood; **not** auto-GO |
| Website booking activation | **NO-GO** until migrations E7/E9/E5 as needed + dual pricing flags + secrets intentionally set |
| Declare production deploy GO | **Forbidden** until hosted evidence is recorded and a later checkpoint explicitly authorizes |

Canonical impact assessment: [`CP-A05.32_PRODUCTION_IMPACT.md`](./CP-A05.32_PRODUCTION_IMPACT.md) (§12 audit; §13 pointer to this pack).
