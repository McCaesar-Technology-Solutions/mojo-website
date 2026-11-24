# CP-A03.6 pricing and audit trace

Doc index: [`README.md`](./README.md). PMS-authoritative quotes (gated) are a separate path — see [`PMS_INTEGRATION.md`](./PMS_INTEGRATION.md).

Implemented price rule for the legacy catalog path is **Model A — dynamic approval pricing**.

`20260803220000_init_mojo.sql` copied the enquiry row into the booking. `20260805120000_enquiry_server_reprice.sql` replaced that: insert reprices from `property_pricing`, and `approve_enquiry` reads `property_pricing` again and overwrites the enquiry totals. There is no admin-confirmed price field.

## Worked example

Guest enquires at GHS 100 × 3 nights. Admin later sets the property rate to GHS 150 and approves the old enquiry. The booking total is the live calculation (150 × 3 plus current cleaning and service), and the enquiry row is rewritten to that same total. The guest-facing enquiry no longer shows 100. The `enquiry.approved` audit row now stores `quoted_*` and `committed_*`.

## Stage map

| Stage | Price source | Stored? | Mutable? | Snapshot? |
|---|---|---|---|---|
| Quote/UI | `property_pricing` via `buildEnquiryTotals` | No | Live catalog | No |
| Enquiry insert | `reprice_enquiry` trigger | `enquiries.nightly_rate`, `cleaning_fee`, `service_fee`, `total`, `currency` | Overwritten on date change and on approval | Until the next reprice |
| Approval | Current `property_pricing` | Booking columns plus enquiry overwrite | Enquiry values replaced | Audit `quoted_*` / `committed_*` |
| Booking | Values written at approval | `bookings.nightly_rate`, `cleaning_fee`, `service_fee`, `total`, `currency` | Not updated by catalog or `admin_update_booking` | Yes |
| Date change | Stay length only | `bookings.nights` becomes `check_out - check_in` | Financial columns unchanged | Audit records `totals_repriced: false` |
| Payment | Deferred Paystack reads `bookings.total` | Payment amount follows the booking row | Catalog changes do not alter it | Same as booking |
| PMS | Occupancy only | No amount is sent | n/a | n/a |

There is no tax column. Service fee is `round(nightly_rate * nights * service_fee_rate)`. Currency is forced to `GHS`. `original_nightly_rate` and `discount_label` are display-only and are not part of the total.

## Booking financial immutability

`admin_update_booking` accepts only `status`, `admin_notes`, `check_in`, and `check_out`. A longer stay updates `nights` and the calendar block and leaves `nightly_rate`, fees, and `total` as committed. `nightly_rate * nights + cleaning_fee + service_fee` can then disagree with `total`. That is the current rule, not a silent catalog reprice.

## Pricing mutation

Admins can upsert `property_pricing` under `pricing_admin_write`. There are no effective dates and one row per property. Existing bookings are not updated. Insert and update now write `pricing.created` / `pricing.updated` with old and new rate, fees, currency, and discount label. No guest PII.

PMS was not changed. Confirm/decline sync still carries no money.
