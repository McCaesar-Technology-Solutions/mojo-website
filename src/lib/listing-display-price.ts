import { TAX_DISCLOSURE } from "./pms-enquiry-quote.ts";
import { verifiedPmsListPrice, type ListingPriceRow } from "./listing-pricing-sync.ts";
import type { Property } from "../types/domain.ts";

export type PricingSourceFlag = "legacy" | "pms";

export type WebsitePricingSettings = {
  new_enquiry_quote_source: PricingSourceFlag;
  public_listing_price_source: PricingSourceFlag;
};

export function customerPricingSource(
  settings: WebsitePricingSettings | null | undefined,
): "legacy" | "pms" | "misconfigured" {
  const listing = settings?.public_listing_price_source ?? "legacy";
  const enquiry = settings?.new_enquiry_quote_source ?? "legacy";
  if (listing === "legacy" && enquiry === "legacy") return "legacy";
  if (listing === "pms" && enquiry === "pms") return "pms";
  return "misconfigured";
}

export function attachListingDisplay(
  property: Property,
  settings: WebsitePricingSettings | null | undefined,
  pmsPrice: ListingPriceRow | null,
): Property {
  const source = customerPricingSource(settings);
  if (source === "legacy") {
    return {
      ...property,
      listingDisplay: {
        kind: "legacy",
        nightly: property.pricing?.nightly_rate ?? 0,
        cleaning: property.pricing?.cleaning_fee ?? 0,
        serviceRate: property.pricing?.service_fee_rate ?? 0.046875,
        original: property.pricing?.original_nightly_rate ?? null,
        currency: "GHS",
      },
    };
  }

  const verified = verifiedPmsListPrice(pmsPrice);
  if (
    source === "misconfigured" ||
    verified.status !== "verified" ||
    verified.nightlyRate == null
  ) {
    return {
      ...property,
      listingDisplay: {
        kind: "unavailable",
        currency: "GHS",
        taxDisclosure: TAX_DISCLOSURE,
      },
    };
  }

  return {
    ...property,
    listingDisplay: {
      kind: "pms",
      nightly: verified.nightlyRate,
      weekly: verified.weeklyRate,
      monthly: verified.monthlyRate,
      annual: verified.annualRate != null && verified.annualRate > 0 ? verified.annualRate : null,
      cleaning: 0,
      serviceRate: 0,
      original: null,
      currency: "GHS",
      sourceUpdatedAt: pmsPrice?.source_updated_at ?? "",
      taxDisclosure: TAX_DISCLOSURE,
    },
  };
}
