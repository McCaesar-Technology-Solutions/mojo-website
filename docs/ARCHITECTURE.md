# Website architecture and decisions

MOJO Apartments public website: TanStack Start on **Vercel** (Nitro `vercel` preset), **Supabase** Auth / Postgres / Storage / Edge Functions. Launch booking path is **Request to Book** only.

## Runtime shape

```
Guest browser
  → Vercel (SSR + server functions)
      → Supabase (anon JWT + RLS for reads / guest writes)
      → service-role only inside server handlers / Edge Functions
  → PMS (optional, when PMS_URL + PMS_SYNC_SECRET configured)
      POST /api/website/quotes | enquiries | confirm | …
PMS → Website
  → POST /api/pms/occupancy
  → POST /api/pms/listing-maps
```

Admin UI lives under `/admin/*` and is gated by `profiles.role = 'admin'` (no open admin signup). Guest trips and wishlist use the same Auth project.

## Decision log

Decisions already written elsewhere are linked, not restated.

| ID | Decision | Record |
| --- | --- | --- |
| A1 | Request-to-Book launch; Instant Book / Paystack deferred | [`AGENTS.md`](../AGENTS.md), [`LAUNCH_CHECKLIST.md`](./LAUNCH_CHECKLIST.md) |
| A2 | No demo catalog fallback when Supabase is configured | [`AGENTS.md`](../AGENTS.md), [`PRODUCT.md`](../PRODUCT.md) |
| A3 | Availability overlap + PMS occupancy under one property lock | [`CP-A02_INVENTORY.md`](./CP-A02_INVENTORY.md) |
| A4 | Model A — approval reprices from live catalog (legacy path) | [`CP-A03.6_PRICING_AUDIT.md`](./CP-A03.6_PRICING_AUDIT.md) |
| A5 | Option A — PMS-authoritative quotes gated by `website_pricing_settings` | [`PMS_INTEGRATION.md`](./PMS_INTEGRATION.md); SQL `20261114110000_*` |
| A6 | Both pricing gates flip together (`legacy,legacy` ↔ `pms,pms`) | `src/lib/website-pricing-policy.ts`, [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md) |
| A7 | Annual never inferred; explicit guest rate-plan only | [`proposals/CP-A05.29_ANNUAL_RATE_PLAN_POLICY.md`](./proposals/CP-A05.29_ANNUAL_RATE_PLAN_POLICY.md) |
| A8 | PMS owns category rates; website does not become a pricing engine | [`PMS_INTEGRATION.md`](./PMS_INTEGRATION.md) |
| A9 | Website and PMS remain separate apps / databases until a reviewed shared-DB cutover | [`SHARED_DB_IDENTITY_PLAN.md`](./SHARED_DB_IDENTITY_PLAN.md) |
| A10 | Prefer additive migrations; never edit applied migration files | [`AGENTS.md`](../AGENTS.md), [`MIGRATIONS.md`](./MIGRATIONS.md) |

## Pricing modes (summary)

| Mode | Listing display | New enquiry quote | Approval |
| --- | --- | --- | --- |
| `legacy,legacy` (production today) | `property_pricing` | Server reprice from `property_pricing` | Model A (live catalog) |
| `pms,pms` (staging/activation only) | Verified `listing_pms_prices` | Accepted signed PMS stay quote | Stores accepted stay totals; does not recompute nightly × nights |

Misaligned flags (`legacy` + `pms`) are treated as misconfigured in listing display helpers.

## Major surfaces

| Surface | Location |
| --- | --- |
| Public marketing + catalog | `src/routes/index.tsx`, `properties/*` |
| Enquiry / quote UI | `src/components/booking/*`, `src/lib/enquiries*.ts` |
| Admin ops | `src/routes/admin/*` |
| PMS inbound APIs | `src/routes/api/pms/*` |
| PMS outbound client | `src/lib/pms.ts` |
| Edge Functions | `supabase/functions/*` |

## Related

- Security: [`SECURITY_BOUNDARIES.md`](./SECURITY_BOUNDARIES.md)
- Deploy: [`VERCEL.md`](./VERCEL.md), [`PRODUCTION.md`](./PRODUCTION.md)
- Staging activation: [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md)
