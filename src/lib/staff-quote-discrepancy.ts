import { compareEnquiryQuoteToVerifiedPmsPrice } from "./enquiry-pms-price.ts";
import { TAX_DISCLOSURE } from "./pms-enquiry-quote.ts";
import type { ListingPriceRow } from "./listing-pricing-sync.ts";

export type StaffQuoteDiscrepancy = {
  originalAccommodation: number;
  originalNightly: number;
  originalCleaningFee: number;
  originalServiceFee: number;
  currentPmsAccommodation: number | null;
  difference: number | null;
  historicalFeesRecorded: boolean;
  taxesUnresolved: true;
  taxDisclosure: string;
  pmsPriceStatus: "verified" | "missing";
  customerReconfirmationNeeded: boolean;
  approvedBookingLocked: boolean;
};

export function staffQuoteDiscrepancy(input: {
  status: string;
  checkIn: string;
  checkOut: string;
  nightlyRate: number;
  cleaningFee: number;
  serviceFee: number;
  total: number;
  currency: string;
  pmsPrice: ListingPriceRow | null;
}): StaffQuoteDiscrepancy {
  const comparison = compareEnquiryQuoteToVerifiedPmsPrice({
    enquiryNightlyRate: input.nightlyRate,
    enquiryTotal: input.total - input.cleaningFee - input.serviceFee,
    enquiryCurrency: input.currency,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    pmsPrice: input.pmsPrice,
  });
  const originalAccommodation =
    Math.round((input.total - input.cleaningFee - input.serviceFee) * 100) / 100;
  const current = comparison.currentPmsStaySubtotal;
  const difference =
    current == null ? null : Math.round((current - originalAccommodation) * 100) / 100;
  const approvedBookingLocked = input.status === "approved";
  const open = input.status === "new" || input.status === "in_review";
  const mismatch = comparison.quoteMatchesCurrentPms === false;
  return {
    originalAccommodation,
    originalNightly: input.nightlyRate,
    originalCleaningFee: input.cleaningFee,
    originalServiceFee: input.serviceFee,
    currentPmsAccommodation: current,
    difference,
    historicalFeesRecorded: input.cleaningFee > 0 || input.serviceFee > 0,
    taxesUnresolved: true,
    taxDisclosure: TAX_DISCLOSURE,
    pmsPriceStatus: comparison.pmsPriceStatus,
    customerReconfirmationNeeded: open && (mismatch || comparison.pmsPriceStatus === "missing"),
    approvedBookingLocked,
  };
}
