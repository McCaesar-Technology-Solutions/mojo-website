import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCustomerStayQuote,
  decideAcceptedPmsQuote,
  QUOTE_STALE_MESSAGE,
} from "./enquiry-quote-identity.ts";
import type { ListingPriceRow } from "./listing-pricing-sync.ts";

const pms: ListingPriceRow = {
  property_id: "11111111-1111-4111-8111-111111111111",
  pms_hotel_id: "22222222-2222-4222-8222-222222222222",
  pms_category_id: "33333333-3333-4333-8333-333333333333",
  currency: "GHS",
  nightly_rate: 800,
  weekly_rate: null,
  monthly_rate: null,
  pricing_verified: true,
  source_updated_at: "2026-11-14T10:00:00.000Z",
};

test("PMS customer quotes omit cleaning and service fees", () => {
  const quote = buildCustomerStayQuote(
    {
      kind: "pms",
      nightly: 800,
      cleaning: 0,
      serviceRate: 0,
      original: null,
      currency: "GHS",
      sourceUpdatedAt: pms.source_updated_at,
      taxDisclosure: "tax",
    },
    "2028-06-01",
    "2028-06-04",
  );
  assert.equal(quote.status, "ready");
  if (quote.status !== "ready") return;
  assert.equal(quote.cleaning, 0);
  assert.equal(quote.serviceFee, 0);
  assert.equal(quote.storedTotal, 2400);
  assert.equal(quote.payableTotalKnown, false);
});

test("same-day checkout is invalid", () => {
  const quote = buildCustomerStayQuote(
    {
      kind: "pms",
      nightly: 800,
      cleaning: 0,
      serviceRate: 0,
      original: null,
      currency: "GHS",
      sourceUpdatedAt: pms.source_updated_at,
      taxDisclosure: "tax",
    },
    "2028-06-01",
    "2028-06-01",
  );
  assert.equal(quote.status, "invalid_dates");
});

test("a PMS rate change between display and submit is stale", () => {
  const displayed = {
    checkIn: "2028-06-01",
    checkOut: "2028-06-04",
    nightlyRate: 800,
    sourceUpdatedAt: "2026-11-14T10:00:00.000Z",
    total: 2400,
  };
  const stale = decideAcceptedPmsQuote({
    displayed,
    current: { ...pms, nightly_rate: 900, source_updated_at: "2026-11-14T12:00:00.000Z" },
    checkIn: "2028-06-01",
    checkOut: "2028-06-04",
  });
  assert.equal(stale.ok, false);
  if (stale.ok) return;
  assert.equal(stale.code, "STALE");
  assert.equal(stale.error, QUOTE_STALE_MESSAGE);

  const fresh = decideAcceptedPmsQuote({
    displayed,
    current: pms,
    checkIn: "2028-06-01",
    checkOut: "2028-06-04",
  });
  assert.equal(fresh.ok, true);
});
