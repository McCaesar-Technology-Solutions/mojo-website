/**
 * Activation gates for Option A. Both stay on legacy until an explicit switch.
 * SQL website_pricing_settings is the runtime source of truth.
 */

export const NEW_ENQUIRY_QUOTE_SOURCE = "legacy" as const;
export const PUBLIC_LISTING_PRICE_SOURCE = "legacy" as const;

export function pmsAuthoritativeQuotesEnabled(
  source: "legacy" | "pms" = NEW_ENQUIRY_QUOTE_SOURCE,
): boolean {
  return source === "pms";
}

export function publicListingUsesVerifiedPmsPrice(
  source: "legacy" | "pms" = PUBLIC_LISTING_PRICE_SOURCE,
): boolean {
  return source === "pms";
}

/** Guest listing, modal, and submit must share this aligned source. */
export const CUSTOMER_PRICING_SOURCE = "legacy" as const;
