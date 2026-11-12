/**
 * Website listing → PMS category identity and requested quantity.
 * Physical rooms stay in the PMS. Browser category ids are never trusted.
 */

export const WORKFLOW_QUANTITY = 1;

export type ListingCategoryMap = {
  property_id: string;
  pms_hotel_id: string;
  pms_category_id: string;
  unit_count: number;
};

export function normalizeEnquiryQuantity(value: unknown): number {
  if (value === undefined || value === null || value === "") return WORKFLOW_QUANTITY;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error("Invalid quantity");
  }
  return value;
}

/** Request-to-Book still books one unit. Greater quantities are schema-ready only. */
export function assertWorkflowQuantity(quantity: number) {
  if (quantity !== WORKFLOW_QUANTITY) {
    throw new Error("This stay is requested as a single unit.");
  }
}

export function resolveEnquiryCategory(input: {
  propertyId: string;
  claimedCategoryId?: string | null;
  map: ListingCategoryMap | null;
}): { pms_category_id: string | null; pms_hotel_id: string | null } {
  const claimed = input.claimedCategoryId?.trim() ? input.claimedCategoryId.trim() : null;

  if (!input.map) {
    if (claimed) {
      throw new Error("This listing is not linked to a PMS category.");
    }
    return { pms_category_id: null, pms_hotel_id: null };
  }

  if (input.map.property_id !== input.propertyId) {
    throw new Error("Category does not match this listing.");
  }
  if (input.map.unit_count < 1) {
    throw new Error("Invalid quantity");
  }
  if (claimed && claimed !== input.map.pms_category_id) {
    throw new Error("Category does not match this listing.");
  }

  return {
    pms_category_id: input.map.pms_category_id,
    pms_hotel_id: input.map.pms_hotel_id,
  };
}

export { verifiedSellableCapacity } from "./listing-category-sync.ts";
