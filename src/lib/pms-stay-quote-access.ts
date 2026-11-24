import type { PricingSourceFlag } from "./listing-display-price.ts";
import { customerPricingSource, type WebsitePricingSettings } from "./listing-display-price.ts";

export type StayQuoteAudience = "guest" | "staff";

/**
 * Staff quotation access is privileged. Guests only receive PMS quotes when both
 * website pricing flags are `pms`. Claiming audience=staff without verified admin
 * must never unlock quotes while flags remain legacy.
 */
export function resolvePmsStayQuoteAccess(input: {
  audience?: StayQuoteAudience;
  settings: WebsitePricingSettings | null | undefined;
  adminVerified: boolean;
}):
  | { ok: true; audience: StayQuoteAudience }
  | { ok: false; code: "LEGACY" | "FORBIDDEN" | "UNAUTHORIZED"; error: string } {
  const audience = input.audience === "staff" ? "staff" : "guest";
  if (audience === "staff") {
    if (!input.adminVerified) {
      return {
        ok: false,
        code: "UNAUTHORIZED",
        error: "Admin access required for staff quotations.",
      };
    }
    return { ok: true, audience: "staff" };
  }

  const source = customerPricingSource(input.settings);
  if (source !== "pms") {
    return { ok: false, code: "LEGACY", error: "PMS stay quotes are not active." };
  }
  return { ok: true, audience: "guest" };
}

export function settingsFromFlags(
  listing: PricingSourceFlag,
  enquiry: PricingSourceFlag,
): WebsitePricingSettings {
  return {
    public_listing_price_source: listing,
    new_enquiry_quote_source: enquiry,
  };
}
