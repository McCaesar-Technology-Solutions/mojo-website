# CP-A05.27 — Annual rate migration proposal (not applied)

Local migration file:

- `supabase/migrations/20261124120000_annual_rate_compatibility.sql`

## Changes

- `listing_pms_prices.annual_rate` (nullable, >= 0)
- `enquiries.accepted_annual_rate`
- `enquiries_accepted_rate_basis_chk` includes `annual`
- Annual basis requires a positive `accepted_annual_rate`
- `reprice_enquiry` preserves `accepted_annual_rate` on update and still uses accepted stay totals (never nightly × nights)
- `upsert_listing_pms_price` accepts optional `p_annual_rate`

## Safety

- Additive and backward compatible
- Does not flip `website_pricing_settings`
- Does not rewrite historical enquiry or booking amounts
- Not applied to hosted/production/staging in this checkpoint
