import assert from "node:assert/strict";
import test from "node:test";
import { authorizePms } from "./pms-authorize.ts";
import {
  DEMO_PMS_TENANT,
  PRODUCTION_PMS_TENANT,
  decideListingMapSync,
  parseListingMapSync,
  verifiedSellableCapacity,
} from "./listing-category-sync.ts";

const propertyId = "11111111-1111-4111-8111-111111111111";
const hotelId = "22222222-2222-4222-8222-222222222222";
const categoryId = "33333333-3333-4333-8333-333333333333";
const otherProperty = "44444444-4444-4444-8444-444444444444";

test("correct hotel and category mapping upserts", () => {
  const parsed = parseListingMapSync({
    tenant: PRODUCTION_PMS_TENANT,
    active: true,
    propertyId,
    hotelId,
    categoryId,
    categoryName: "Deluxe",
    sellableUnitCount: 3,
    capacityVerified: true,
  });
  assert.equal("error" in parsed, false);
  const decision = decideListingMapSync({
    expectedTenant: PRODUCTION_PMS_TENANT,
    payload: parsed as never,
    existingByProperty: null,
    occupyingPropertyId: null,
  });
  assert.equal(decision.ok, true);
  if (decision.ok) {
    assert.equal(decision.action, "upsert");
    if (decision.action === "upsert") {
      assert.equal(decision.hotelId, hotelId);
      assert.equal(decision.categoryId, categoryId);
      assert.equal(decision.sellableUnitCount, 3);
      assert.equal(decision.capacityVerified, true);
    }
  }
});

test("invalid category id is rejected", () => {
  const parsed = parseListingMapSync({
    tenant: PRODUCTION_PMS_TENANT,
    active: true,
    propertyId,
    hotelId,
    categoryId: "not-a-uuid",
    capacityVerified: true,
    sellableUnitCount: 1,
  });
  assert.equal("error" in parsed, true);
});

test("duplicate category mapping is rejected", () => {
  const parsed = parseListingMapSync({
    tenant: PRODUCTION_PMS_TENANT,
    active: true,
    propertyId,
    hotelId,
    categoryId,
    capacityVerified: true,
    sellableUnitCount: 1,
  });
  assert.equal("error" in parsed, false);
  const decision = decideListingMapSync({
    expectedTenant: PRODUCTION_PMS_TENANT,
    payload: parsed as never,
    existingByProperty: null,
    occupyingPropertyId: otherProperty,
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) assert.equal(decision.code, "DUPLICATE_CATEGORY");
});

test("duplicate synchronization of the same listing is accepted", () => {
  const parsed = parseListingMapSync({
    tenant: PRODUCTION_PMS_TENANT,
    active: true,
    propertyId,
    hotelId,
    categoryId,
    capacityVerified: true,
    sellableUnitCount: 1,
  });
  const decision = decideListingMapSync({
    expectedTenant: PRODUCTION_PMS_TENANT,
    payload: parsed as never,
    existingByProperty: {
      property_id: propertyId,
      pms_hotel_id: hotelId,
      pms_category_id: categoryId,
    },
    occupyingPropertyId: null,
  });
  assert.equal(decision.ok, true);
});

test("unauthorized requests fail closed", () => {
  const prev = process.env.PMS_SYNC_SECRET;
  process.env.PMS_SYNC_SECRET = "website-sync-secret-16";
  try {
    const bad = new Request("http://localhost/api/pms/listing-maps", {
      headers: { authorization: "Bearer other-secret-16xxxx" },
    });
    assert.equal(authorizePms(bad), false);
    const missing = new Request("http://localhost/api/pms/listing-maps");
    assert.equal(authorizePms(missing), false);
    const ok = new Request("http://localhost/api/pms/listing-maps", {
      headers: { authorization: "Bearer website-sync-secret-16" },
    });
    assert.equal(authorizePms(ok), true);
  } finally {
    if (prev === undefined) delete process.env.PMS_SYNC_SECRET;
    else process.env.PMS_SYNC_SECRET = prev;
  }
});

test("demo PMS payloads cannot update production website maps", () => {
  const parsed = parseListingMapSync({
    tenant: DEMO_PMS_TENANT,
    active: true,
    propertyId,
    hotelId,
    categoryId,
    capacityVerified: true,
    sellableUnitCount: 1,
  });
  assert.equal("error" in parsed, false);
  const decision = decideListingMapSync({
    expectedTenant: PRODUCTION_PMS_TENANT,
    payload: parsed as never,
    existingByProperty: null,
    occupyingPropertyId: null,
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) assert.equal(decision.code, "DEMO_ISOLATION");
});

test("capacity changes are stored only when PMS verified them", () => {
  const verified = parseListingMapSync({
    tenant: PRODUCTION_PMS_TENANT,
    active: true,
    propertyId,
    hotelId,
    categoryId,
    sellableUnitCount: 4,
    capacityVerified: true,
  });
  assert.equal("error" in verified, false);
  const unverified = parseListingMapSync({
    tenant: PRODUCTION_PMS_TENANT,
    active: true,
    propertyId,
    hotelId,
    categoryId,
    sellableUnitCount: 4,
    capacityVerified: false,
  });
  assert.equal("error" in unverified, true);
});

test("missing capacity is distinguishable from verified stock", () => {
  assert.equal(verifiedSellableCapacity({ unit_count: 1 }), null);
  assert.equal(verifiedSellableCapacity({ capacity_verified: false, unit_count: 1 }), null);
  assert.equal(
    verifiedSellableCapacity({
      capacity_verified: true,
      sellable_unit_count: 0,
      unit_count: 1,
    }),
    0,
  );
  assert.equal(
    verifiedSellableCapacity({
      capacity_verified: true,
      sellable_unit_count: 2,
      unit_count: 2,
    }),
    2,
  );
});

test("quantity 1 workflow does not use a capacity snapshot", () => {
  const parsed = parseListingMapSync({
    tenant: PRODUCTION_PMS_TENANT,
    active: true,
    propertyId,
    hotelId,
    categoryId,
    sellableUnitCount: 5,
    capacityVerified: true,
  });
  assert.equal("error" in parsed, false);
  if (!("error" in parsed)) {
    assert.equal(parsed.sellableUnitCount, 5);
  }
  assert.equal(verifiedSellableCapacity({ unit_count: 1, capacity_verified: false }), null);
});
