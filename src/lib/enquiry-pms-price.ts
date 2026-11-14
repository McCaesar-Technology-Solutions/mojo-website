import {
  PMS_LIST_CURRENCY,
  verifiedPmsListPrice,
  type ListingPriceRow,
} from "./listing-pricing-sync.ts";

function stayNights(checkIn: string, checkOut: string): number {
  const start = Date.parse(`${checkIn}T00:00:00Z`);
  const end = Date.parse(`${checkOut}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round((end - start) / 86_400_000);
}

export function compareEnquiryQuoteToVerifiedPmsPrice(input: {
  enquiryNightlyRate: number;
  enquiryTotal: number;
  enquiryCurrency: string;
  checkIn: string;
  checkOut: string;
  pmsPrice: ListingPriceRow | null;
}): {
  historicalQuoteUnchanged: true;
  pmsPriceStatus: "verified" | "missing";
  quoteMatchesCurrentPms: boolean | null;
  currentPmsStaySubtotal: number | null;
} {
  const verified = verifiedPmsListPrice(input.pmsPrice);
  if (verified.status !== "verified" || verified.nightlyRate == null) {
    return {
      historicalQuoteUnchanged: true,
      pmsPriceStatus: "missing",
      quoteMatchesCurrentPms: null,
      currentPmsStaySubtotal: null,
    };
  }
  const nights = stayNights(input.checkIn, input.checkOut);
  const currentPmsStaySubtotal = Math.round(verified.nightlyRate * nights * 100) / 100;
  const matches =
    input.enquiryCurrency === PMS_LIST_CURRENCY &&
    Math.abs(input.enquiryNightlyRate - verified.nightlyRate) < 0.009 &&
    Math.abs(input.enquiryTotal - currentPmsStaySubtotal) < 0.009;
  return {
    historicalQuoteUnchanged: true,
    pmsPriceStatus: "verified",
    quoteMatchesCurrentPms: matches,
    currentPmsStaySubtotal,
  };
}
