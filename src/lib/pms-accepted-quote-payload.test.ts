import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAcceptedQuoteForPmsSync } from "./pms-accepted-quote-payload.ts";

const base = {
  check_in: "2028-06-01",
  check_out: "2029-06-01",
  accepted_nightly_rate: 800,
  accepted_weekly_rate: 5000,
  accepted_monthly_rate: 18000,
  accepted_annual_rate: 96000,
  accepted_stay_total: 96000,
  accepted_rate_basis: "annual" as const,
  quote_fingerprint: "fp-annual",
  quote_expires_at: "2026-11-14T12:15:00.000Z",
  pms_category_id: "33333333-3333-4333-8333-333333333333",
};

test("accepted annual quotes preserve the PMS accommodation subtotal", () => {
  const payload = buildAcceptedQuoteForPmsSync({
    enquiry: base,
    hotelId: "22222222-2222-4222-8222-222222222222",
    categoryId: "33333333-3333-4333-8333-333333333333",
  });
  assert.ok(payload);
  assert.equal(payload!.rateType, "annual");
  assert.equal(payload!.annualRate, 96000);
  assert.equal(payload!.accommodationSubtotal, 96000);
  assert.notEqual(payload!.accommodationSubtotal, 800 * 365);
});

test("incomplete accepted quote identity is omitted rather than invented", () => {
  assert.equal(
    buildAcceptedQuoteForPmsSync({
      enquiry: { ...base, quote_fingerprint: null },
      hotelId: "22222222-2222-4222-8222-222222222222",
      categoryId: "33333333-3333-4333-8333-333333333333",
    }),
    null,
  );
});
