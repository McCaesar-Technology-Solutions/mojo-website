import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPmsAuthoritativeEnquiryQuote,
  legacyWebsiteStayQuote,
  preserveHistoricalEnquiryQuote,
  TAX_DISCLOSURE,
} from "./pms-enquiry-quote.ts";
import {
  NEW_ENQUIRY_QUOTE_SOURCE,
  PUBLIC_LISTING_PRICE_SOURCE,
  pmsAuthoritativeQuotesEnabled,
  publicListingUsesVerifiedPmsPrice,
} from "./website-pricing-policy.ts";
import type { ListingPriceRow } from "./listing-pricing-sync.ts";

const pmsPrice: ListingPriceRow = {
  property_id: "11111111-1111-4111-8111-111111111111",
  pms_hotel_id: "22222222-2222-4222-8222-222222222222",
  pms_category_id: "33333333-3333-4333-8333-333333333333",
  currency: "GHS",
  nightly_rate: 800,
  weekly_rate: 5000,
  monthly_rate: 18000,
  pricing_verified: true,
  source_updated_at: "2026-11-14T10:00:00.000Z",
};

test("new PMS-authoritative quotes include no website cleaning or service fees", () => {
  const quote = buildPmsAuthoritativeEnquiryQuote({
    checkIn: "2028-06-01",
    checkOut: "2028-06-04",
    pmsPrice,
  });
  assert.equal(quote.ok, true);
  if (!quote.ok) return;
  assert.equal(quote.cleaningFee, 0);
  assert.equal(quote.websiteServiceFee, 0);
  assert.equal(quote.accommodationSubtotal, 2400);
  assert.equal(quote.storedTotal, 2400);
  assert.equal(quote.payableTotalKnown, false);
  assert.equal(quote.taxAmountsInvented, false);
  assert.equal(quote.taxDisclosure, TAX_DISCLOSURE);
  const legacy = legacyWebsiteStayQuote({
    nightlyRate: 800,
    nights: 3,
    cleaningFee: 200,
    serviceFeeRate: 0.046875,
  });
  assert.ok(legacy.total > quote.storedTotal);
  assert.ok(legacy.serviceFee > 0);
});

test("missing PMS pricing fails closed instead of using property_pricing", () => {
  const quote = buildPmsAuthoritativeEnquiryQuote({
    checkIn: "2028-06-01",
    checkOut: "2028-06-04",
    pmsPrice: null,
  });
  assert.equal(quote.ok, false);
  if (quote.ok) return;
  assert.equal(quote.code, "PMS_PRICE_UNAVAILABLE");
});

test("historical enquiry quotes including recorded fees are preserved", () => {
  const stored = {
    nightly_rate: 100,
    cleaning_fee: 50,
    service_fee: 14,
    total: 364,
  };
  assert.deepEqual(preserveHistoricalEnquiryQuote(stored), stored);
});

test("public listing prices and new-enquiry SQL remain on legacy until activated", () => {
  assert.equal(NEW_ENQUIRY_QUOTE_SOURCE, "legacy");
  assert.equal(PUBLIC_LISTING_PRICE_SOURCE, "legacy");
  assert.equal(pmsAuthoritativeQuotesEnabled(), false);
  assert.equal(publicListingUsesVerifiedPmsPrice(), false);
});
