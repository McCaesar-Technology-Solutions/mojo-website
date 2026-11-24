import assert from "node:assert/strict";
import { test } from "node:test";
import { mapPmsQuoteErrorForGuest, PMS_ANNUAL_PERIOD_MESSAGE } from "./pms-stay-quote.ts";

test("invalid annual duration surfaces the non-proration guest message", () => {
  assert.equal(
    mapPmsQuoteErrorForGuest("INVALID_ANNUAL_DATES", "fallback"),
    PMS_ANNUAL_PERIOD_MESSAGE,
  );
  assert.match(PMS_ANNUAL_PERIOD_MESSAGE, /not prorated/i);
});

test("missing category annual rate stays understandable without inventing a price", () => {
  const message = mapPmsQuoteErrorForGuest("MISSING_PRICE", "fallback");
  assert.match(message, /annual rate may be missing/i);
  assert.doesNotMatch(message, /nightly/i);
});

test("unrelated PMS errors keep the provided fallback", () => {
  assert.equal(
    mapPmsQuoteErrorForGuest("PMS_ERROR", "Could not quote stay."),
    "Could not quote stay.",
  );
});
