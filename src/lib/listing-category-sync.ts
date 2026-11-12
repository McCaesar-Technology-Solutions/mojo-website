/**
 * Trusted PMS → website listing-category map.
 * Browser and public website requests never write this table.
 * unit_count default 1 is not verified PMS capacity.
 */

export const PRODUCTION_PMS_TENANT = "production";
export const DEMO_PMS_TENANT = "demo";

export type PmsTenant = typeof PRODUCTION_PMS_TENANT | typeof DEMO_PMS_TENANT;

export type ListingMapSyncInput = {
  tenant: PmsTenant;
  active: boolean;
  propertyId: string;
  hotelId?: string;
  categoryId?: string;
  categoryName?: string | null;
  sellableUnitCount?: number | null;
  capacityVerified?: boolean;
};

export type ListingMapRow = {
  property_id: string;
  pms_hotel_id: string;
  pms_category_id: string;
};

export type ListingMapSyncDecision =
  | { ok: true; action: "clear" }
  | {
      ok: true;
      action: "upsert";
      hotelId: string;
      categoryId: string;
      categoryName: string | null;
      sellableUnitCount: number | null;
      capacityVerified: boolean;
    }
  | { ok: false; code: string; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function parseListingMapSync(
  raw: unknown,
): ListingMapSyncInput | { error: string; code: string } {
  if (!raw || typeof raw !== "object") {
    return { error: "Invalid payload.", code: "INVALID" };
  }
  const body = raw as Record<string, unknown>;
  const tenant = body.tenant;
  if (tenant !== PRODUCTION_PMS_TENANT && tenant !== DEMO_PMS_TENANT) {
    return { error: "Invalid tenant.", code: "INVALID" };
  }
  if (typeof body.active !== "boolean") {
    return { error: "Invalid payload.", code: "INVALID" };
  }
  if (!isUuid(body.propertyId)) {
    return { error: "Invalid property.", code: "INVALID" };
  }
  if (!body.active) {
    return {
      tenant,
      active: false,
      propertyId: body.propertyId,
    };
  }
  if (!isUuid(body.hotelId) || !isUuid(body.categoryId)) {
    return { error: "Invalid category mapping.", code: "INVALID" };
  }
  const capacityVerified = body.capacityVerified === true;
  const sellable = body.sellableUnitCount;
  if (capacityVerified) {
    if (typeof sellable !== "number" || !Number.isInteger(sellable) || sellable < 0) {
      return { error: "Invalid capacity.", code: "INVALID" };
    }
  } else if (sellable != null) {
    return { error: "Unverified capacity cannot include a unit count.", code: "INVALID" };
  }
  const name = body.categoryName;
  return {
    tenant,
    active: true,
    propertyId: body.propertyId,
    hotelId: body.hotelId,
    categoryId: body.categoryId,
    categoryName: typeof name === "string" && name.trim() ? name.trim().slice(0, 120) : null,
    sellableUnitCount: capacityVerified ? (sellable as number) : null,
    capacityVerified,
  };
}

export function decideListingMapSync(input: {
  expectedTenant: PmsTenant;
  payload: ListingMapSyncInput;
  existingByProperty: ListingMapRow | null;
  occupyingPropertyId: string | null;
}): ListingMapSyncDecision {
  void input.existingByProperty;
  if (
    input.payload.tenant !== PRODUCTION_PMS_TENANT ||
    input.expectedTenant !== PRODUCTION_PMS_TENANT
  ) {
    return {
      ok: false,
      code: "DEMO_ISOLATION",
      error: "Demo PMS data cannot update this website.",
    };
  }
  if (!input.payload.active) {
    return { ok: true, action: "clear" };
  }

  const hotelId = input.payload.hotelId!;
  const categoryId = input.payload.categoryId!;
  if (input.occupyingPropertyId && input.occupyingPropertyId !== input.payload.propertyId) {
    return {
      ok: false,
      code: "DUPLICATE_CATEGORY",
      error: "That PMS category is already mapped to another listing.",
    };
  }

  return {
    ok: true,
    action: "upsert",
    hotelId,
    categoryId,
    categoryName: input.payload.categoryName ?? null,
    sellableUnitCount: input.payload.capacityVerified
      ? (input.payload.sellableUnitCount ?? null)
      : null,
    capacityVerified: input.payload.capacityVerified === true,
  };
}

/** Never treat listing_category_maps.unit_count as live PMS stock. */
export function verifiedSellableCapacity(input: {
  capacity_verified?: boolean;
  sellable_unit_count?: number | null;
  unit_count?: number;
}): number | null {
  if (input.capacity_verified !== true) return null;
  if (input.sellable_unit_count == null || input.sellable_unit_count < 0) return null;
  return input.sellable_unit_count;
}
