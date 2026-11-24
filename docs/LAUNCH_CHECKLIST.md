# Launch checklist (Request to Book)

Do these in order before opening the site to guests. Paystack Instant Book is deferred.

Full migration catalog and hosted rules: [MIGRATIONS.md](./MIGRATIONS.md). Doc index: [README.md](./README.md).

## 1. Database

In Supabase SQL Editor (if not already applied):

1. Init migration: [`supabase/migrations/20260803220000_init_mojo.sql`](../supabase/migrations/20260803220000_init_mojo.sql)
2. Server reprice: [`supabase/migrations/20260805120000_enquiry_server_reprice.sql`](../supabase/migrations/20260805120000_enquiry_server_reprice.sql)
3. Request-only launch: [`supabase/migrations/20260805130000_request_only_launch.sql`](../supabase/migrations/20260805130000_request_only_launch.sql)
4. PMS enquiry columns: [`supabase/migrations/20260818100000_pms_enquiry_link.sql`](../supabase/migrations/20260818100000_pms_enquiry_link.sql)
5. PMS occupancy reason: [`supabase/migrations/20260926000000_pms_occupancy_blocks.sql`](../supabase/migrations/20260926000000_pms_occupancy_blocks.sql)
6. Inventory hardening (CP-A02): **already applied and verified on hosted Supabase. Do not reapply** `20261007120000`, `20261007120100_availability_blocks_exclusion.sql`, `20261007120200`, `20261007120300`, or `20261015120000_availability_blocks_serialize_trigger.sql`. Details and the distinction from disposable-local tests are in [`docs/CP-A02_INVENTORY.md`](./CP-A02_INVENTORY.md).
7. Seed inventory: [`supabase/seed.sql`](../supabase/seed.sql)
8. Confirm Table Editor → `properties` has **8 published** rows, all `booking_mode = request`
9. Sign up once on the live site, then promote admin:

```sql
update public.profiles set role = 'admin' where id = '<your-auth-user-uuid>';
```

## 2. App env (Vercel + local)

Confirm Production:

- `VITE_APP_ENV=production`
- `VITE_APP_URL=https://your-domain-or-vercel-url` (no trailing slash)
- `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY`
- `VITE_WHATSAPP_NUMBER` (optional; digits with country code)
- `SUPABASE_SERVICE_ROLE_KEY` (server only — never `VITE_`)

## 3. Auth redirect URLs

Supabase → Authentication → URL configuration:

- Site URL = production `VITE_APP_URL`
- Redirect allow list includes production + `http://localhost:5173/**`

## 4. Email for new enquiries (recommended)

Deploy `notify-enquiry` and wire a Database Webhook on `enquiries` INSERT, **or** poll `/admin/enquiries` daily until email is live.

```bash
npx supabase functions deploy notify-enquiry
```

## 5. Smoke test (must all pass)

| Flow | Expect |
| --- | --- |
| `/` and `/properties` | Live DB listings only (empty if unseeded — never demo inventory) |
| Property → Request to Book | Row in `enquiries`; amounts match `property_pricing` |
| Admin approve enquiry | Booking created + calendar block |
| Guest `/account/trips` | Sees enquiry + confirmed booking |
| Admin property CRUD | Create / publish / price works |
| Wishlist (signed in) | Saves and lists live properties |
| Sitemap `/sitemap.xml` | Includes published property URLs |

## 6. Go-live posture

- No demo catalog fallback
- No localStorage fake enquiries
- Instant Book UI hidden; all inventory forced to Request to Book
- Footer / WhatsApp only shown when a real number is configured

## Deferred (Paystack)

Keep Edge Functions in the repo. Do not set `PAYSTACK_ENABLED=true` for launch. The Paystack functions refuse every call until that flag is exactly `true`. When Instant Book is intentionally enabled: set the flag, deploy the Paystack functions, flip selected properties to `instant`, and re-enable Instant Book UI.
