import assert from "node:assert/strict";
import test from "node:test";
import { staffQuoteDiscrepancy } from "./staff-quote-discrepancy.ts";

test("staff view keeps the original quote and shows the PMS difference", () => {
  const view = staffQuoteDiscrepancy({
    status: "new",
    nightlyRate: 800,
    cleaningFee: 50,
    serviceFee: 14,
    total: 2464,
    currency: "GHS",
    currentPmsAccommodation: 2700,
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
    nightlyRate: 800,
    cleaningFee: 0,
    serviceFee: 0,
    total: 2400,
    currency: "GHS",
    currentPmsAccommodation: 2700,
  });
  assert.equal(view.approvedBookingLocked, true);
  assert.equal(view.customerReconfirmationNeeded, false);
});

test("weekly PMS stay totals are compared without a website calculator", () => {
  const view = staffQuoteDiscrepancy({
    status: "new",
    nightlyRate: 800,
    cleaningFee: 0,
    serviceFee: 0,
    total: 5000,
    currency: "GHS",
    currentPmsAccommodation: 5600,
  });
  assert.equal(view.originalAccommodation, 5000);
  assert.equal(view.difference, 600);
  assert.equal(view.customerReconfirmationNeeded, true);
});
