import { buildPmsAuthoritativeEnquiryQuote } from "./pms-enquiry-quote.ts";
import { calcStayTotal, nightsBetween } from "./format.ts";
import type { ListingDisplay } from "../types/domain.ts";
import type { ListingPriceRow } from "./listing-pricing-sync.ts";

export const QUOTE_STALE_MESSAGE =
  "This accommodation quote is no longer current. Review the updated amount and send again.";

export const QUOTE_UNAVAILABLE_MESSAGE =
  "Accommodation pricing is unavailable for this stay. An unverified website price cannot be used.";

export type AcceptedPmsQuote = {
  checkIn: string;
  checkOut: string;
  nightlyRate: number;
  sourceUpdatedAt: string;
  total: number;
};

export type CustomerStayQuote =
  | {
      status: "ready";
      source: "legacy" | "pms_list";
      nights: number;
      nightly: number;
      cleaning: number;
      serviceFee: number;
      subtotal: number;
      storedTotal: number;
      payableTotalKnown: boolean;
      taxDisclosure: string | null;
      accepted: AcceptedPmsQuote | null;
    }
  | { status: "unavailable"; error: string }
  | { status: "invalid_dates"; error: string };

export function buildCustomerStayQuote(
  display: ListingDisplay | undefined,
  checkIn: string,
  checkOut: string,
): CustomerStayQuote {
  const nights = nightsBetween(checkIn, checkOut);
  if (nights <= 0) {
    return { status: "invalid_dates", error: "Check-out must be after check-in." };
  }
  if (!display || display.kind === "unavailable") {
    return { status: "unavailable", error: QUOTE_UNAVAILABLE_MESSAGE };
  }
  if (display.kind === "pms") {
    const quote = buildPmsAuthoritativeEnquiryQuote({
      checkIn,
      checkOut,
      pmsPrice: {
        property_id: "00000000-0000-4000-8000-000000000000",
        pms_hotel_id: "00000000-0000-4000-8000-000000000001",
        pms_category_id: "00000000-0000-4000-8000-000000000002",
        currency: "GHS",
        nightly_rate: display.nightly,
        weekly_rate: null,
        monthly_rate: null,
        pricing_verified: true,
        source_updated_at: display.sourceUpdatedAt,
      },
    });
    if (!quote.ok) {
      return {
        status: quote.code === "INVALID_DATES" ? "invalid_dates" : "unavailable",
        error: quote.error,
      };
    }
    return {
      status: "ready",
      source: "pms_list",
      nights: quote.nights,
      nightly: quote.nightlyRate,
      cleaning: 0,
      serviceFee: 0,
      subtotal: quote.accommodationSubtotal,
      storedTotal: quote.storedTotal,
      payableTotalKnown: false,
      taxDisclosure: quote.taxDisclosure,
      accepted: {
        checkIn,
        checkOut,
        nightlyRate: quote.nightlyRate,
        sourceUpdatedAt: display.sourceUpdatedAt,
        total: quote.storedTotal,
      },
    };
  }

  const totals = calcStayTotal(display.nightly, nights, display.cleaning, display.serviceRate);
  return {
    status: "ready",
    source: "legacy",
    nights,
    nightly: display.nightly,
    cleaning: display.cleaning,
    serviceFee: totals.serviceFee,
    subtotal: totals.subtotal,
    storedTotal: totals.total,
    payableTotalKnown: true,
    taxDisclosure: null,
    accepted: null,
  };
}

export function decideAcceptedPmsQuote(input: {
  displayed: AcceptedPmsQuote | null | undefined;
  current: ListingPriceRow | null;
  checkIn: string;
  checkOut: string;
}):
  | { ok: true; quote: AcceptedPmsQuote }
  | { ok: false; code: "STALE" | "UNAVAILABLE" | "INVALID_DATES"; error: string } {
  const built = buildPmsAuthoritativeEnquiryQuote({
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    pmsPrice: input.current,
  });
  if (!built.ok) {
    return {
      ok: false,
      code: built.code === "INVALID_DATES" ? "INVALID_DATES" : "UNAVAILABLE",
      error: built.code === "INVALID_DATES" ? built.error : QUOTE_UNAVAILABLE_MESSAGE,
    };
  }
  const currentIdentity: AcceptedPmsQuote = {
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    nightlyRate: built.nightlyRate,
    sourceUpdatedAt: input.current?.source_updated_at ?? "",
    total: built.storedTotal,
  };
  const displayed = input.displayed;
  if (
    !displayed ||
    displayed.checkIn !== currentIdentity.checkIn ||
    displayed.checkOut !== currentIdentity.checkOut ||
    displayed.sourceUpdatedAt !== currentIdentity.sourceUpdatedAt ||
    Math.abs(displayed.nightlyRate - currentIdentity.nightlyRate) > 0.009
  ) {
    return { ok: false, code: "STALE", error: QUOTE_STALE_MESSAGE };
  }
  return { ok: true, quote: currentIdentity };
}
