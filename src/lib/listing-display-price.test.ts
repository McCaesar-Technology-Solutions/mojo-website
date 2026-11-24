import assert from "node:assert/strict";
import test from "node:test";
import { attachListingDisplay, customerPricingSource } from "./listing-display-price.ts";
import type { Property } from "../types/domain.ts";
import type { ListingPriceRow } from "./listing-pricing-sync.ts";

const property = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "stay",
  title: "Stay",
  type: "Apartment",
  status: "published",
  booking_mode: "request",
  city: "Accra",
  area: null,
  country: "Ghana",
  description: null,
  bedrooms: 1,
  bathrooms: 1,
  max_guests: 2,
  size_sqm: null,
  rating: null,
  review_count: 0,
  is_featured: false,
  check_in_time: "15:00",
  check_out_time: "11:00",
  house_rules: [],
  policies: [],
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
  pricing: {
    id: "pr",
    property_id: "11111111-1111-4111-8111-111111111111",
    nightly_rate: 100,
    original_nightly_rate: 120,
    cleaning_fee: 40,
    service_fee_rate: 0.1,
    currency: "GHS",
    discount_label: null,
  },
} as Property;

const pms: ListingPriceRow = {
  property_id: property.id,
  pms_hotel_id: "22222222-2222-4222-8222-222222222222",
  pms_category_id: "33333333-3333-4333-8333-333333333333",
  currency: "GHS",
  nightly_rate: 800,
  weekly_rate: null,
  monthly_rate: null,
  annual_rate: null,
  pricing_verified: true,
  source_updated_at: "2026-11-14T10:00:00.000Z",
};

test("legacy settings keep catalog prices including original rates", () => {
  const next = attachListingDisplay(
    property,
    { new_enquiry_quote_source: "legacy", public_listing_price_source: "legacy" },
    pms,
  );
  assert.equal(next.listingDisplay?.kind, "legacy");
  if (next.listingDisplay?.kind !== "legacy") return;
  assert.equal(next.listingDisplay.nightly, 100);
  assert.equal(next.listingDisplay.cleaning, 40);
});

test("aligned PMS settings never fall back to property_pricing", () => {
  const missing = attachListingDisplay(
    property,
    { new_enquiry_quote_source: "pms", public_listing_price_source: "pms" },
    null,
  );
  assert.equal(missing.listingDisplay?.kind, "unavailable");
  const priced = attachListingDisplay(
    property,
    { new_enquiry_quote_source: "pms", public_listing_price_source: "pms" },
    pms,
  );
  assert.equal(priced.listingDisplay?.kind, "pms");
  if (priced.listingDisplay?.kind !== "pms") return;
  assert.equal(priced.listingDisplay.nightly, 800);
  assert.equal(priced.listingDisplay.cleaning, 0);
  assert.equal(priced.listingDisplay.serviceRate, 0);
});

test("mixed flags are not a customer pricing source", () => {
  assert.equal(
    customerPricingSource({
      new_enquiry_quote_source: "pms",
      public_listing_price_source: "legacy",
    }),
    "misconfigured",
  );
});
