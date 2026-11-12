import assert from "node:assert/strict";
import test from "node:test";
import {
  assertWorkflowQuantity,
  normalizeEnquiryQuantity,
  resolveEnquiryCategory,
  WORKFLOW_QUANTITY,
} from "./listing-category.ts";

const map = {
  property_id: "prop-1",
  pms_hotel_id: "hotel-1",
  pms_category_id: "cat-1",
  unit_count: 1,
};

test("existing requests without quantity default to 1", () => {
  assert.equal(normalizeEnquiryQuantity(undefined), 1);
  assert.equal(normalizeEnquiryQuantity(null), 1);
  assert.equal(normalizeEnquiryQuantity(""), 1);
  assert.equal(WORKFLOW_QUANTITY, 1);
  assert.doesNotThrow(() => assertWorkflowQuantity(1));
});

test("invalid quantities are rejected", () => {
  assert.throws(() => normalizeEnquiryQuantity(0), /Invalid quantity/);
  assert.throws(() => normalizeEnquiryQuantity(-1), /Invalid quantity/);
  assert.throws(() => normalizeEnquiryQuantity(1.5), /Invalid quantity/);
  assert.throws(() => normalizeEnquiryQuantity("2"), /Invalid quantity/);
  assert.throws(() => assertWorkflowQuantity(2), /single unit/);
});

test("trusted mapping supplies category identity", () => {
  assert.deepEqual(resolveEnquiryCategory({ propertyId: "prop-1", map }), {
    pms_category_id: "cat-1",
    pms_hotel_id: "hotel-1",
  });
  assert.deepEqual(
    resolveEnquiryCategory({
      propertyId: "prop-1",
      claimedCategoryId: "cat-1",
      map,
    }),
    { pms_category_id: "cat-1", pms_hotel_id: "hotel-1" },
  );
});

test("browser category ids are not authoritative", () => {
  assert.throws(
    () =>
      resolveEnquiryCategory({
        propertyId: "prop-1",
        claimedCategoryId: "forged-cat",
        map,
      }),
    /Category does not match/,
  );
  assert.throws(
    () =>
      resolveEnquiryCategory({
        propertyId: "prop-1",
        claimedCategoryId: "cat-1",
        map: null,
      }),
    /not linked/,
  );
  assert.deepEqual(resolveEnquiryCategory({ propertyId: "prop-1", map: null }), {
    pms_category_id: null,
    pms_hotel_id: null,
  });
});

test("single-unit maps remain compatible", () => {
  const resolved = resolveEnquiryCategory({ propertyId: "prop-1", map });
  assert.equal(map.unit_count, 1);
  assert.equal(resolved.pms_category_id, "cat-1");
});
