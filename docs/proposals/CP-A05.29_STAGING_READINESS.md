# CP-A05.29 — Dedicated staging readiness

Operator execution steps after authorization: [`CP-A05.30_STAGING_RUNBOOK.md`](./CP-A05.30_STAGING_RUNBOOK.md). Preflight evidence: [`CP-A05.30_STAGING_PREFLIGHT.md`](./CP-A05.30_STAGING_PREFLIGHT.md).

## Goal

Stand up an isolated Website ↔ PMS staging stack for Request-to-Book with the
signed quotation contract (including explicit annual rate plans), without
touching production credentials, payments, or live guest data.

## Architecture (dedicated)

| Component | Requirement |
|-----------|-------------|
| PMS app | Separate Vercel project or preview deployment of `feat/cp-a05-26-website-pricing-reconcile` (≥ `f4db80c`; annual explicit) |
| Website app | Separate Vercel project or preview of `feat/cp-a05-27-website-pms-contract` (≥ annual + CP-A05.29 harness commits) |
| PMS database | New Supabase project (or branch DB), not production |
| Website database | New Supabase project (or branch DB), not production |
| Sync secret | Unique `WEBSITE_SYNC_SECRET` / `PMS_SYNC_SECRET` ≥ 16 chars, staging-only |
| JWT / service role | Staging project keys only; never paste production service-role into staging env |
| Payments | Paystack keys unset / disabled; Instant Book remains off |
| Notifications | `RESEND_API_KEY` unset; confirm no SMS provider keys |

## Migrations (website staging only)

Apply reviewed additive migrations in filename order through:

- `20261114130000_pms_stay_quote_identity.sql`
- `20261124120000_annual_rate_compatibility.sql`

Do **not** apply to production in this checkpoint. Keep
`website_pricing_settings` at `legacy,legacy` until an explicit dual-gate flip.

## Seed / mappings

1. Create test hotel + category with nightly/weekly/monthly and optional annual.
2. Map one published website listing via listing-maps sync.
3. Push verified list prices (including `annualRate` when present).
4. Use synthetic guest emails (`*@example.test`).

## Feature-flag procedure

1. Health-check both apps against staging DBs with flags `legacy,legacy`.
2. Flip **both** `public_listing_price_source` and `new_enquiry_quote_source` to `pms` in one transaction on staging only.
3. Verify quote → enquiry → PMS confirm → `approve_enquiry` → booking.
4. Rollback: set both flags back to `legacy` in one transaction.

## Health checks

- Website `/` and property page load without service-role leakage in HTML.
- `POST /api/website/quotes` with staging bearer returns signed quote.
- Unauthorized staff quote rejected.
- Explicit annual request on exact year succeeds; without annual rate fails closed.
- Paystack/Resend paths unused in logs.

## Estimated cost implications (order of magnitude)

| Item | Approx. monthly |
|------|-----------------|
| 2× Supabase free/pro staging projects | $0–$25 each |
| 2× Vercel hobby/pro preview projects | $0–$20 |
| Domains / extra seats | optional |
| Paystack / Resend | $0 if disabled |

No paid infrastructure should be created without explicit authorization.
Prefer free-tier staging projects for this checkpoint.

## Authorization gates before creation

- [ ] Owner approves new Supabase projects
- [ ] Owner approves new Vercel projects / env vars
- [ ] Staging secrets generated and stored in a vault (not git)
- [ ] Production env files remain untouched
