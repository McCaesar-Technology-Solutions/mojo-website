import assert from "node:assert/strict";
import test from "node:test";
import {
  bindPmsStayEnquiryQuote,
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
import type { PmsStayQuote } from "./pms-stay-quote.ts";

const pmsStay: PmsStayQuote = {
  currency: "GHS",
  propertyId: "11111111-1111-4111-8111-111111111111",
  hotelId: "22222222-2222-4222-8222-222222222222",
  categoryId: "33333333-3333-4333-8333-333333333333",
  checkIn: "2028-06-01",
  checkOut: "2028-06-04",
  quantity: 1,
  nights: 3,
  rateType: "nightly",
  rateBasisLabel: "Nightly",
  nightlyRate: 800,
  weeklyRate: 5000,
  monthlyRate: 18000,
  annualRate: 0,
  accommodationSubtotal: 2400,
  cleaningFee: 0,
  websiteServiceFee: 0,
  payableTotalKnown: false,
  taxesUnresolved: true,
  taxDisclosure: TAX_DISCLOSURE,
  inventoryHeld: false,
  issuedAt: "2026-11-14T12:00:00.000Z",
  expiresAt: "2026-11-14T12:15:00.000Z",
  fingerprint: "fp",
};

test("new PMS-authoritative quotes include no website cleaning or service fees", () => {
  const quote = bindPmsStayEnquiryQuote(pmsStay);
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
  const quote = bindPmsStayEnquiryQuote(null);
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
