/**
 * Option A new-enquiry quotes: PMS accommodation only.
 * Public listing display stays on property_pricing until explicitly activated.
 */

import { calcStayTotal } from "./format.ts";
import { verifiedPmsListPrice, type ListingPriceRow } from "./listing-pricing-sync.ts";

export const TAX_DISCLOSURE =
  "GRA hospitality taxes and other hotel charges are calculated by the PMS at confirmation. This accommodation subtotal is not the final payable total.";

export type PmsEnquiryQuote =
  | {
      ok: true;
      source: "pms_list";
      currency: "GHS";
      nights: number;
      nightlyRate: number;
      accommodationSubtotal: number;
      cleaningFee: 0;
      websiteServiceFee: 0;
      storedTotal: number;
      payableTotalKnown: false;
      taxDisclosure: string;
      taxAmountsInvented: false;
    }
  | { ok: false; code: "PMS_PRICE_UNAVAILABLE" | "INVALID_DATES"; error: string };

function stayNights(checkIn: string, checkOut: string): number {
  const start = Date.parse(`${checkIn}T00:00:00Z`);
  const end = Date.parse(`${checkOut}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round((end - start) / 86_400_000);
}

export function buildPmsAuthoritativeEnquiryQuote(input: {
  checkIn: string;
  checkOut: string;
  pmsPrice: ListingPriceRow | null;
}): PmsEnquiryQuote {
  const nights = stayNights(input.checkIn, input.checkOut);
  if (nights <= 0) {
    return { ok: false, code: "INVALID_DATES", error: "Check-out must be after check-in." };
  }
  const verified = verifiedPmsListPrice(input.pmsPrice);
  if (verified.status !== "verified" || verified.nightlyRate == null) {
    return {
      ok: false,
      code: "PMS_PRICE_UNAVAILABLE",
      error: "PMS pricing is unavailable. An unverified website price cannot be used.",
    };
  }
  const accommodationSubtotal = Math.round(verified.nightlyRate * nights * 100) / 100;
  return {
    ok: true,
    source: "pms_list",
    currency: "GHS",
    nights,
    nightlyRate: verified.nightlyRate,
    accommodationSubtotal,
    cleaningFee: 0,
    websiteServiceFee: 0,
    storedTotal: accommodationSubtotal,
    payableTotalKnown: false,
    taxDisclosure: TAX_DISCLOSURE,
    taxAmountsInvented: false,
  };
}

/** Legacy catalog math — not used by the PMS-authoritative enquiry path. */
export function legacyWebsiteStayQuote(input: {
  nightlyRate: number;
  nights: number;
  cleaningFee: number;
  serviceFeeRate: number;
}) {
  return calcStayTotal(input.nightlyRate, input.nights, input.cleaningFee, input.serviceFeeRate);
}

export function preserveHistoricalEnquiryQuote<
  T extends { nightly_rate: number; cleaning_fee: number; service_fee: number; total: number },
>(stored: T): T {
  return stored;
}
