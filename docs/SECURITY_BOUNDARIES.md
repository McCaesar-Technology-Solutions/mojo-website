# Security boundaries

Rules that must hold for every environment. Do not weaken them to “just make it work.”

## Trust boundaries

| Boundary | Trusted side | Untrusted side |
| --- | --- | --- |
| Browser ↔ website app | Server handlers, Edge Functions | Any client body, query, or `VITE_*` value |
| Website ↔ Supabase | RLS + `is_admin()` / ownership checks | Anon key in the browser |
| Website ↔ PMS | Shared `PMS_SYNC_SECRET` (≥ 16 chars), HMAC quote fingerprints | Public network, guest JWT alone |
| Admin bootstrap | SQL role promotion by an operator | Any signup UI path |

## Secrets classification

| Variable | Where it may live | Must never |
| --- | --- | --- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Client bundle | Be mistaken for service role |
| `VITE_APP_URL`, `VITE_APP_ENV`, `VITE_WHATSAPP_NUMBER` | Client | Carry secrets |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel server env, Edge Function secrets, local `.env.local` | Appear as `VITE_*` or in HTML/JS |
| `PMS_SYNC_SECRET` / PMS `WEBSITE_SYNC_SECRET` | Server env both apps | Ship to browser or logs |
| `PAYSTACK_*`, `RESEND_API_KEY` | Server / Edge Functions only | Be set on Request-to-Book launch unless intentionally enabling those paths |

Copy [`.env.example`](../.env.example) for names only. Never commit real values.

## Authorization

- **Admin**: `profiles.role = 'admin'` after operator SQL. No “sign up as admin.”
- **Guest data**: RLS — own enquiries, bookings, wishlist, profile (cannot self-promote).
- **Anon**: published catalog reads; enquiry insert; no audit logs.
- **PMS inbound** (`/api/pms/*`): `Authorization: Bearer <PMS_SYNC_SECRET>` with timing-safe compare (`src/lib/pms-authorize.ts`). Reject if secret shorter than 16 characters.
- **Staff PMS quotation**: verified website admin required; claiming “staff” without admin must not bypass legacy guest gates (`src/lib/pms-stay-quote-access.ts`).
- **Quote integrity**: accepted PMS quotes verified by fingerprint against the sync secret before storage / sync (`src/lib/pms-stay-quote-sign.ts`). Client-edited amounts are not authoritative.

## Pricing activation gates

`website_pricing_settings` (single row, service-role / admin read) controls:

- `public_listing_price_source` ∈ {`legacy`,`pms`}
- `new_enquiry_quote_source` ∈ {`legacy`,`pms`}

Production must stay `legacy,legacy` until an authorized dual-gate flip. Flip both in one transaction; rollback both together. See [`proposals/CP-A05.30_STAGING_RUNBOOK.md`](./proposals/CP-A05.30_STAGING_RUNBOOK.md).

## Payments and notifications

- `PAYSTACK_ENABLED` must be exactly `true` before Paystack Edge Functions accept work. Launch keeps it unset/false.
- Staging must omit live Paystack keys, Resend, and SMS providers so tests cannot message real guests or charge cards.
- Refund recovery never treats an admin click alone as proof of a provider refund — see [`PAYSTACK_REFUND_RECOVERY.md`](./PAYSTACK_REFUND_RECOVERY.md).

## Data isolation (staging)

Dedicated staging databases and secrets for website and PMS. Staging env must not point at production Supabase URLs or production sync secrets. Synthetic guests use `*@example.test`. Checklist: [`proposals/CP-A05.29_STAGING_READINESS.md`](./proposals/CP-A05.29_STAGING_READINESS.md).

## Verification

- RLS: [`RLS_CHECKLIST.md`](./RLS_CHECKLIST.md)
- Occupancy concurrency: [`CP-A02_INVENTORY.md`](./CP-A02_INVENTORY.md)
- Compromised admin / secrets rotation: [`RUNBOOKS.md`](./RUNBOOKS.md)
