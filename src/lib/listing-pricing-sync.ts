/**
 * Trusted PMS → website category list pricing.
 * Does not write property_pricing or enquiry quotes.
 * Browser and public website requests never write this table.
 */

import { DEMO_PMS_TENANT, PRODUCTION_PMS_TENANT, type PmsTenant } from "./listing-category-sync.ts";

export const PMS_LIST_CURRENCY = "GHS" as const;

export type ListingPricingInput = {
  tenant: PmsTenant;
  propertyId: string;
  hotelId: string;
  categoryId: string;
  currency: typeof PMS_LIST_CURRENCY;
  nightlyRate: number;
  weeklyRate: number | null;
  monthlyRate: number | null;
  annualRate: number | null;
  pricingVerified: true;
  sourceUpdatedAt: string;
};

export type ListingPriceRow = {
  property_id: string;
  pms_hotel_id: string;
  pms_category_id: string;
  currency: string;
  nightly_rate: number;
  weekly_rate: number | null;
  monthly_rate: number | null;
  annual_rate: number | null;
  pricing_verified: boolean;
  source_updated_at: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function asMoney(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

function asOptionalMoney(value: unknown): number | null | undefined {
  if (value == null) return null;
  const money = asMoney(value);
  return money ?? undefined;
}

export function parseListingPricing(
  raw: unknown,
): ListingPricingInput | { error: string; code: string } {
  if (!raw || typeof raw !== "object") {
    return { error: "Invalid pricing payload.", code: "INVALID_PRICE" };
  }
  const body = raw as Record<string, unknown>;
  if (body.tenant !== PRODUCTION_PMS_TENANT && body.tenant !== DEMO_PMS_TENANT) {
    return { error: "Invalid tenant.", code: "INVALID" };
  }
  if (!isUuid(body.propertyId) || !isUuid(body.hotelId) || !isUuid(body.categoryId)) {
    return { error: "Invalid category mapping.", code: "INVALID" };
  }
  if (body.currency !== PMS_LIST_CURRENCY) {
    return { error: "Currency must be GHS.", code: "INVALID_CURRENCY" };
  }
  if (body.pricingVerified !== true) {
    return { error: "Unverified pricing cannot be published.", code: "UNVERIFIED_PRICE" };
  }
  const nightly = asMoney(body.nightlyRate);
  if (nightly == null) return { error: "Invalid nightly rate.", code: "INVALID_PRICE" };
  if (nightly < 0) return { error: "Rates cannot be negative.", code: "INVALID_PRICE" };
  if (nightly === 0) return { error: "Category nightly rate is missing.", code: "MISSING_PRICE" };
  const weekly = asOptionalMoney(body.weeklyRate);
  const monthly = asOptionalMoney(body.monthlyRate);
  const annual = body.annualRate === undefined ? null : asOptionalMoney(body.annualRate);
  if (weekly === undefined || monthly === undefined || annual === undefined) {
    return { error: "Invalid weekly, monthly, or annual rate.", code: "INVALID_PRICE" };
  }
  if ((weekly ?? 0) < 0 || (monthly ?? 0) < 0 || (annual ?? 0) < 0) {
    return { error: "Rates cannot be negative.", code: "INVALID_PRICE" };
  }
  if (typeof body.sourceUpdatedAt !== "string" || !body.sourceUpdatedAt.trim()) {
    return { error: "Missing pricing source time.", code: "INVALID_PRICE" };
  }
  return {
    tenant: body.tenant,
    propertyId: body.propertyId,
    hotelId: body.hotelId,
    categoryId: body.categoryId,
    currency: PMS_LIST_CURRENCY,
    nightlyRate: nightly,
    weeklyRate: weekly,
    monthlyRate: monthly,
    annualRate: annual,
    pricingVerified: true,
    sourceUpdatedAt: body.sourceUpdatedAt,
  };
}

export function decideListingPricingSync(input: {
  expectedTenant: PmsTenant;
  payload: ListingPricingInput;
  mapped: { pms_hotel_id: string; pms_category_id: string } | null;
  existing: ListingPriceRow | null;
}): { ok: true; action: "upsert" | "unchanged" } | { ok: false; code: string; error: string } {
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
  if (!input.mapped) {
    return {
      ok: false,
      code: "UNMAPPED",
      error: "Unmapped listings cannot publish PMS pricing.",
    };
  }
  if (
    input.mapped.pms_hotel_id !== input.payload.hotelId ||
    input.mapped.pms_category_id !== input.payload.categoryId
  ) {
    return {
      ok: false,
      code: "CATEGORY_MISMATCH",
      error: "Pricing hotel or category does not match the listing map.",
    };
  }
  const existing = input.existing;
  if (
    existing &&
    existing.pricing_verified &&
    existing.pms_hotel_id === input.payload.hotelId &&
    existing.pms_category_id === input.payload.categoryId &&
    existing.currency === input.payload.currency &&
    Number(existing.nightly_rate) === input.payload.nightlyRate &&
    Number(existing.weekly_rate ?? 0) === Number(input.payload.weeklyRate ?? 0) &&
    Number(existing.monthly_rate ?? 0) === Number(input.payload.monthlyRate ?? 0) &&
    Number(existing.annual_rate ?? 0) === Number(input.payload.annualRate ?? 0)
  ) {
    return { ok: true, action: "unchanged" };
  }
  return { ok: true, action: "upsert" };
}

export function verifiedPmsListPrice(row: ListingPriceRow | null): {
  status: "verified" | "missing";
  nightlyRate: number | null;
  weeklyRate: number | null;
  monthlyRate: number | null;
  annualRate: number | null;
} {
  if (!row || row.pricing_verified !== true || Number(row.nightly_rate) <= 0) {
    return {
      status: "missing",
      nightlyRate: null,
      weeklyRate: null,
      monthlyRate: null,
      annualRate: null,
    };
  }
  return {
    status: "verified",
    nightlyRate: Number(row.nightly_rate),
    weeklyRate: row.weekly_rate == null ? null : Number(row.weekly_rate),
    monthlyRate: row.monthly_rate == null ? null : Number(row.monthly_rate),
    annualRate: row.annual_rate == null ? null : Number(row.annual_rate),
  };
}
