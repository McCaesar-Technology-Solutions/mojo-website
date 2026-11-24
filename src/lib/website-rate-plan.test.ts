import assert from "node:assert/strict";
import { test } from "node:test";
import {
  annualBillingPeriodEnd,
  guestMayRequestAnnual,
  rateTypeForQuoteRequest,
} from "./website-rate-plan.ts";

test("February 29 anniversary lands on February 28", () => {
  assert.equal(annualBillingPeriodEnd("2028-02-29"), "2029-02-28");
});

test("annual offer requires exact year and a published annual rate", () => {
  assert.equal(
    guestMayRequestAnnual({
      checkIn: "2028-06-01",
      checkOut: "2029-06-01",
      annualRate: 96000,
    }),
    true,
  );
  assert.equal(
    guestMayRequestAnnual({
      checkIn: "2028-06-01",
      checkOut: "2029-06-01",
      annualRate: null,
    }),
    false,
  );
  assert.equal(
    guestMayRequestAnnual({
      checkIn: "2028-06-01",
      checkOut: "2029-05-31",
      annualRate: 96000,
    }),
    false,
  );
});

test("auto plan omits rateType so PMS uses non-annual heuristics", () => {
  assert.equal(rateTypeForQuoteRequest("auto"), undefined);
  assert.equal(rateTypeForQuoteRequest("annual"), "annual");
});
