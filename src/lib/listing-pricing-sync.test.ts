import assert from "node:assert/strict";
import test from "node:test";
import { DEMO_PMS_TENANT, PRODUCTION_PMS_TENANT } from "./listing-category-sync.ts";
import {
  decideListingPricingSync,
  parseListingPricing,
  verifiedPmsListPrice,
} from "./listing-pricing-sync.ts";
import { compareEnquiryQuoteToVerifiedPmsPrice } from "./enquiry-pms-price.ts";

const propertyId = "11111111-1111-4111-8111-111111111111";
const hotelId = "22222222-2222-4222-8222-222222222222";
const categoryId = "33333333-3333-4333-8333-333333333333";

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    tenant: PRODUCTION_PMS_TENANT,
    propertyId,
    hotelId,
    categoryId,
    currency: "GHS",
    nightlyRate: 800,
    weeklyRate: 5000,
    monthlyRate: 18000,
    pricingVerified: true,
    sourceUpdatedAt: "2026-11-14T10:00:00.000Z",
    ...overrides,
  };
}

test("verified PMS category price is accepted for the mapped listing", () => {
  const parsed = parseListingPricing(validBody());
  assert.equal("error" in parsed, false);
  const decision = decideListingPricingSync({
    expectedTenant: PRODUCTION_PMS_TENANT,
    payload: parsed as never,
    mapped: { pms_hotel_id: hotelId, pms_category_id: categoryId },
    existing: null,
  });
  assert.equal(decision.ok, true);
  if (decision.ok) assert.equal(decision.action, "upsert");
});

test("repeated synchronization of the same rates is idempotent", () => {
  const parsed = parseListingPricing(validBody());
  const decision = decideListingPricingSync({
    expectedTenant: PRODUCTION_PMS_TENANT,
    payload: parsed as never,
    mapped: { pms_hotel_id: hotelId, pms_category_id: categoryId },
    existing: {
      property_id: propertyId,
      pms_hotel_id: hotelId,
      pms_category_id: categoryId,
      currency: "GHS",
      nightly_rate: 800,
      weekly_rate: 5000,
      monthly_rate: 18000,
      pricing_verified: true,
      source_updated_at: "2026-11-14T09:00:00.000Z",
    },
  });
  assert.equal(decision.ok, true);
  if (decision.ok) assert.equal(decision.action, "unchanged");
});

test("wrong hotel or category pricing is rejected", () => {
  const parsed = parseListingPricing(validBody());
  const decision = decideListingPricingSync({
    expectedTenant: PRODUCTION_PMS_TENANT,
    payload: parsed as never,
    mapped: { pms_hotel_id: hotelId, pms_category_id: "44444444-4444-4444-8444-444444444444" },
    existing: null,
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) assert.equal(decision.code, "CATEGORY_MISMATCH");
});

test("unmapped listings cannot publish pricing", () => {
  const parsed = parseListingPricing(validBody());
  const decision = decideListingPricingSync({
    expectedTenant: PRODUCTION_PMS_TENANT,
    payload: parsed as never,
    mapped: null,
    existing: null,
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) assert.equal(decision.code, "UNMAPPED");
});

test("invalid currency and negative amounts are rejected", () => {
  const currency = parseListingPricing(validBody({ currency: "USD" }));
  assert.equal("error" in currency, true);
  if ("error" in currency) assert.equal(currency.code, "INVALID_CURRENCY");
  const negative = parseListingPricing(validBody({ nightlyRate: -20 }));
  assert.equal("error" in negative, true);
});

test("missing pricing is not presented as verified", () => {
  assert.equal(verifiedPmsListPrice(null).status, "missing");
  assert.equal(
    verifiedPmsListPrice({
      property_id: propertyId,
      pms_hotel_id: hotelId,
      pms_category_id: categoryId,
      currency: "GHS",
      nightly_rate: 0,
      weekly_rate: null,
      monthly_rate: null,
      pricing_verified: false,
      source_updated_at: "2026-11-14T10:00:00.000Z",
    }).status,
    "missing",
  );
});

test("demo synchronization is blocked", () => {
  const parsed = parseListingPricing(validBody({ tenant: DEMO_PMS_TENANT }));
  assert.equal("error" in parsed, false);
  const decision = decideListingPricingSync({
    expectedTenant: PRODUCTION_PMS_TENANT,
    payload: parsed as never,
    mapped: { pms_hotel_id: hotelId, pms_category_id: categoryId },
    existing: null,
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) assert.equal(decision.code, "DEMO_ISOLATION");
});

test("enquiry quotes stay historically unchanged after a PMS list-price update", () => {
  const review = compareEnquiryQuoteToVerifiedPmsPrice({
    enquiryNightlyRate: 800,
    enquiryTotal: 2400,
    enquiryCurrency: "GHS",
    checkIn: "2028-06-01",
    checkOut: "2028-06-04",
    pmsPrice: {
      property_id: propertyId,
      pms_hotel_id: hotelId,
      pms_category_id: categoryId,
      currency: "GHS",
      nightly_rate: 900,
      weekly_rate: null,
      monthly_rate: null,
      pricing_verified: true,
      source_updated_at: "2026-11-14T10:00:00.000Z",
    },
  });
  assert.equal(review.historicalQuoteUnchanged, true);
  assert.equal(review.quoteMatchesCurrentPms, false);
  assert.equal(review.currentPmsStaySubtotal, 2700);
});
