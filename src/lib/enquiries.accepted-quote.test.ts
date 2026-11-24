import assert from "node:assert/strict";
import test from "node:test";
import { hasAcceptedPmsStayQuoteFields } from "./enquiries-accepted-quote.ts";

const complete = {
  accepted_total: 96000,
  accepted_nightly_rate: 800,
  accepted_rate_basis: "annual" as const,
  quote_fingerprint: "fp-annual",
  quote_hotel_id: "22222222-2222-4222-8222-222222222222",
  quote_category_id: "33333333-3333-4333-8333-333333333333",
};

test("complete accepted PMS quote fields allow client submit while totals rebuild", () => {
  assert.equal(hasAcceptedPmsStayQuoteFields(complete), true);
});

test("listing-only or incomplete quote fields do not bypass the totals gate", () => {
  assert.equal(hasAcceptedPmsStayQuoteFields({}), false);
  assert.equal(
    hasAcceptedPmsStayQuoteFields({
      ...complete,
      quote_fingerprint: undefined,
    }),
    false,
  );
  assert.equal(
    hasAcceptedPmsStayQuoteFields({
      ...complete,
      accepted_total: undefined,
    }),
    false,
  );
  assert.equal(
    hasAcceptedPmsStayQuoteFields({
      accepted_total: 96000,
      accepted_nightly_rate: 800,
      // missing rate basis + hotel/category identity
    }),
    false,
  );
});
