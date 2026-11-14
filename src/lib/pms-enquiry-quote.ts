/**
 * Option A new-enquiry quotes: PMS accommodation only.
 * Stay amounts come from the PMS quote API, not a website calculator.
 */

import { calcStayTotal } from "./format.ts";
import type { PmsStayQuote } from "./pms-stay-quote.ts";

export const TAX_DISCLOSURE =
  "GRA hospitality taxes and other hotel charges are calculated by the PMS at checkout. They are not included in this accommodation subtotal, which is not the final payable total.";

export type PmsEnquiryQuote =
  | {
      ok: true;
      source: "pms_stay";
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

export function bindPmsStayEnquiryQuote(pmsStay: PmsStayQuote | null): PmsEnquiryQuote {
  if (!pmsStay) {
    return {
      ok: false,
      code: "PMS_PRICE_UNAVAILABLE",
      error: "PMS pricing is unavailable. An unverified website price cannot be used.",
    };
  }
  if (pmsStay.checkOut <= pmsStay.checkIn) {
    return { ok: false, code: "INVALID_DATES", error: "Check-out must be after check-in." };
  }
  return {
    ok: true,
    source: "pms_stay",
    currency: "GHS",
    nights: pmsStay.nights,
    nightlyRate: pmsStay.nightlyRate,
    accommodationSubtotal: pmsStay.accommodationSubtotal,
    cleaningFee: 0,
    websiteServiceFee: 0,
    storedTotal: pmsStay.accommodationSubtotal,
    payableTotalKnown: false,
    taxDisclosure: pmsStay.taxDisclosure || TAX_DISCLOSURE,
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
