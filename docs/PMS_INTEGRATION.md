# Website ↔ PMS integration contract

Authoritative rates and room inventory live in the **PMS**. The website stores listing maps, verified list prices, enquiries, and bookings. Multi-room booking is out of scope for the initial integration.

Canonical annual selection rule: [`proposals/CP-A05.29_ANNUAL_RATE_PLAN_POLICY.md`](./proposals/CP-A05.29_ANNUAL_RATE_PLAN_POLICY.md).  
Architecture context: [`ARCHITECTURE.md`](./ARCHITECTURE.md).  
Security: [`SECURITY_BOUNDARIES.md`](./SECURITY_BOUNDARIES.md).

## Configuration

| Website env | Purpose |
| --- | --- |
| `PMS_URL` | Origin of the PMS app (no trailing slash) |
| `PMS_SYNC_SECRET` | Shared bearer (≥ 16 chars); same value as PMS `WEBSITE_SYNC_SECRET` |
| `PMS_SYNC_TENANT` | Optional; `demo` vs default `production` for map sync expectations |

`isPmsConfigured()` requires both URL and a secret of length ≥ 16 (`src/lib/pms.ts`).

## Inbound (PMS → website)

Authenticated with `Authorization: Bearer <PMS_SYNC_SECRET>`.

| Route | Body (summary) | Effect |
| --- | --- | --- |
| `POST /api/pms/occupancy` | `{ propertyId, blocks[] }` | `replace_pms_occupancy`. Empty `blocks` **clears** all `reason='pms'` rows for that property. Omitted/malformed `blocks` → Zod 400, no change. |
| `POST /api/pms/listing-maps` | Category map (+ optional `pricing`) | Upserts `listing_category_maps` and, when pricing present and mapped, `listing_pms_prices` (incl. optional `annualRate`). |

## Outbound (website → PMS)

Same bearer secret. Paths are relative to `PMS_URL`.

| Path | When |
| --- | --- |
| `POST /api/website/quotes` | Guest/staff stay quote (signed response) |
| `POST /api/website/enquiries` | Sync new enquiry (+ optional `acceptedQuote`) |
| `POST /api/website/enquiries/confirm` | After website `approve_enquiry` |
| `POST /api/website/enquiries/decline` | Admin decline |
| `POST /api/website/enquiries/cancel` | Cancel path |
| `POST /api/website/enquiries/dates` | Reschedule |
| `POST /api/website/enquiries/status` | Read-only lookup |

## Stay quote shape

Types and canonical fingerprint string: `src/lib/pms-stay-quote.ts` (must match PMS `websiteStayQuoteCanonical` from CP-A05.26+).

Required contract properties:

- Currency `GHS`; `quantity` fixed at `1` for this release
- `rateType`: `nightly` \| `weekly` \| `monthly` \| `annual`
- Category rates on the quote; accommodation subtotal from PMS (never recomputed as nightly × nights for weekly/monthly/annual)
- `inventoryHeld: false` on usable quotes (a quote does not reserve inventory)
- `fingerprint` HMAC-verified with the sync secret before accept/store/sync
- Annual: explicit `rateType: "annual"` only; never inferred from dates; never prorated

## Website persistence

| Store | Role |
| --- | --- |
| `listing_category_maps` | Trusted listing → PMS hotel/category identity |
| `listing_pms_prices` | Verified list prices for mapped listings |
| `website_pricing_settings` | Dual activation gates (default both `legacy`) |
| `enquiries.accepted_*` / quote identity columns | Snapshot of the signed stay the guest accepted |
| `availability_blocks` (`reason=pms`) | Occupancy pushed from PMS |

Legacy path still uses `property_pricing` until gates flip. Historical amounts are not rewritten by quote migrations.

## Guest journey (Request to Book + PMS)

1. Browse published listing (legacy catalog or PMS list prices when gated on).
2. Choose dates; optionally select **Annual** when offered (`src/lib/website-rate-plan.ts`).
3. Website requests PMS quote; verifies fingerprint; shows amount.
4. Guest submits enquiry; server stores accepted quote identity when PMS mode is on.
5. Website syncs enquiry to PMS.
6. Admin approves → `approve_enquiry` (property inventory lock) → booking; confirm on PMS.
7. PMS occupancy sync keeps the public calendar coherent with reservations.

## Failure posture

- Unconfigured PMS → quote/sync returns unconfigured / 503; legacy Request-to-Book still works when flags are legacy.
- Invalid signature / expired / stale quote → reject; do not invent a substitute price.
- Missing annual rate or invalid annual dates → fail closed (no silent monthly fallback).
- Room unavailable between enquiry and approval → approval/confirm fails; no double booking via exclusion + locks ([`CP-A02_INVENTORY.md`](./CP-A02_INVENTORY.md)).

## Local verification harnesses

| Script | Purpose |
| --- | --- |
| `scripts/cp-a05-28-run.sh` | Disposable website+PMS E2E |
| `scripts/cp-a05-29-run.sh` | Approval lifecycle + browser fixture smoke |
| `scripts/cp-a05-4-local-handshake.sh` | Listing-map handshake |
| `scripts/verify-migration-sequence.sh` | Apply all migrations on throwaway Postgres |

These never target production databases.
