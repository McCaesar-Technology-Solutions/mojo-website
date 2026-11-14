import { TAX_DISCLOSURE } from "./pms-enquiry-quote.ts";
import { calcStayTotal, nightsBetween } from "./format.ts";
import type { ListingDisplay } from "../types/domain.ts";
import {
  acceptedFromPmsStayQuote,
  pmsStayQuoteIsExpired,
  pmsStayQuotesAlign,
  type AcceptedPmsStayQuote,
  type PmsStayQuote,
} from "./pms-stay-quote.ts";

export const QUOTE_STALE_MESSAGE =
  "This accommodation quote is no longer current. Review the updated amount and send again.";

export const QUOTE_UNAVAILABLE_MESSAGE =
  "Accommodation pricing is unavailable for this stay. An unverified website price cannot be used.";

export const QUOTE_EXPIRED_MESSAGE =
  "This accommodation quote has expired. Review the updated amount and send again.";

export type { AcceptedPmsStayQuote };

export type CustomerStayQuote =
  | {
      status: "ready";
      source: "legacy" | "pms_stay";
      nights: number;
      nightly: number;
      cleaning: number;
      serviceFee: number;
      subtotal: number;
      storedTotal: number;
      rateBasisLabel: string | null;
      payableTotalKnown: boolean;
      taxDisclosure: string | null;
      accepted: AcceptedPmsStayQuote | null;
    }
  | { status: "pending"; error: string }
  | { status: "unavailable"; error: string }
  | { status: "invalid_dates"; error: string };

export function buildCustomerStayQuote(
  display: ListingDisplay | undefined,
  checkIn: string,
  checkOut: string,
  pmsStay: PmsStayQuote | null | undefined = null,
): CustomerStayQuote {
  const nights = nightsBetween(checkIn, checkOut);
  if (nights <= 0) {
    return { status: "invalid_dates", error: "Check-out must be after check-in." };
  }
  if (!display || display.kind === "unavailable") {
    return { status: "unavailable", error: QUOTE_UNAVAILABLE_MESSAGE };
  }
  if (display.kind === "pms") {
    if (!pmsStay) {
      return { status: "pending", error: "Retrieving the PMS accommodation quote." };
    }
    if (pmsStay.checkIn !== checkIn || pmsStay.checkOut !== checkOut) {
      return { status: "pending", error: "Retrieving the PMS accommodation quote." };
    }
    if (pmsStayIsUnusable(pmsStay)) {
      return { status: "unavailable", error: QUOTE_UNAVAILABLE_MESSAGE };
    }
    return {
      status: "ready",
      source: "pms_stay",
      nights: pmsStay.nights,
      nightly: pmsStay.nightlyRate,
      cleaning: 0,
      serviceFee: 0,
      subtotal: pmsStay.accommodationSubtotal,
      storedTotal: pmsStay.accommodationSubtotal,
      rateBasisLabel: pmsStay.rateBasisLabel,
      payableTotalKnown: false,
      taxDisclosure: pmsStay.taxDisclosure || TAX_DISCLOSURE,
      accepted: acceptedFromPmsStayQuote(pmsStay, display.sourceUpdatedAt),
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
    rateBasisLabel: null,
    payableTotalKnown: true,
    taxDisclosure: null,
    accepted: null,
  };
}

export function decideAcceptedPmsQuote(input: {
  displayed: AcceptedPmsStayQuote | null | undefined;
  current: PmsStayQuote | null;
  checkIn: string;
  checkOut: string;
  propertyId: string;
  now?: Date;
}):
  | { ok: true; quote: AcceptedPmsStayQuote }
  | { ok: false; code: "STALE" | "UNAVAILABLE" | "INVALID_DATES" | "EXPIRED"; error: string } {
  if (input.checkOut <= input.checkIn) {
    return { ok: false, code: "INVALID_DATES", error: "Check-out must be after check-in." };
  }
  if (!input.current) {
    return { ok: false, code: "UNAVAILABLE", error: QUOTE_UNAVAILABLE_MESSAGE };
  }
  if (pmsStayQuoteIsExpired(input.current, input.now)) {
    return { ok: false, code: "EXPIRED", error: QUOTE_EXPIRED_MESSAGE };
  }
  if (pmsStayIsUnusable(input.current) || input.current.propertyId !== input.propertyId) {
    return { ok: false, code: "UNAVAILABLE", error: QUOTE_UNAVAILABLE_MESSAGE };
  }
  const displayed = input.displayed;
  if (
    !displayed ||
    displayed.checkIn !== input.checkIn ||
    displayed.checkOut !== input.checkOut ||
    !pmsStayQuotesAlign(displayed, input.current)
  ) {
    return { ok: false, code: "STALE", error: QUOTE_STALE_MESSAGE };
  }
  return { ok: true, quote: acceptedFromPmsStayQuote(input.current, displayed.sourceUpdatedAt) };
}

function pmsStayIsUnusable(quote: PmsStayQuote): boolean {
  return (
    quote.currency !== "GHS" ||
    quote.quantity !== 1 ||
    quote.inventoryHeld !== false ||
    quote.cleaningFee !== 0 ||
    quote.websiteServiceFee !== 0 ||
    quote.accommodationSubtotal <= 0
  );
}
