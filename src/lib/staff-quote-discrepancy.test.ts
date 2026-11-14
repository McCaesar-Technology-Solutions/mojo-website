import assert from "node:assert/strict";
import test from "node:test";
import { staffQuoteDiscrepancy } from "./staff-quote-discrepancy.ts";
import type { ListingPriceRow } from "./listing-pricing-sync.ts";

const pms: ListingPriceRow = {
  property_id: "11111111-1111-4111-8111-111111111111",
  pms_hotel_id: "22222222-2222-4222-8222-222222222222",
  pms_category_id: "33333333-3333-4333-8333-333333333333",
  currency: "GHS",
  nightly_rate: 900,
  weekly_rate: null,
  monthly_rate: null,
  pricing_verified: true,
  source_updated_at: "2026-11-14T12:00:00.000Z",
};

test("staff view keeps the original quote and shows the PMS difference", () => {
  const view = staffQuoteDiscrepancy({
    status: "new",
    checkIn: "2028-06-01",
    checkOut: "2028-06-04",
    nightlyRate: 800,
    cleaningFee: 50,
    serviceFee: 14,
    total: 2464,
    currency: "GHS",
    pmsPrice: pms,
  });
  assert.equal(view.originalAccommodation, 2400);
  assert.equal(view.originalCleaningFee, 50);
  assert.equal(view.historicalFeesRecorded, true);
  assert.equal(view.currentPmsAccommodation, 2700);
  assert.equal(view.difference, 300);
  assert.equal(view.customerReconfirmationNeeded, true);
  assert.equal(view.approvedBookingLocked, false);
  assert.equal(view.taxesUnresolved, true);
});

test("approved bookings are not marked for silent reprice", () => {
  const view = staffQuoteDiscrepancy({
    status: "approved",
    checkIn: "2028-06-01",
    checkOut: "2028-06-04",
    nightlyRate: 800,
    cleaningFee: 0,
    serviceFee: 0,
    total: 2400,
    currency: "GHS",
    pmsPrice: pms,
  });
  assert.equal(view.approvedBookingLocked, true);
  assert.equal(view.customerReconfirmationNeeded, false);
});
