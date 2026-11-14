import { TAX_DISCLOSURE } from "./pms-enquiry-quote.ts";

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
  nightlyRate: number;
  cleaningFee: number;
  serviceFee: number;
  total: number;
  currency: string;
  currentPmsAccommodation: number | null;
}): StaffQuoteDiscrepancy {
  const originalAccommodation =
    Math.round((input.total - input.cleaningFee - input.serviceFee) * 100) / 100;
  const current = input.currentPmsAccommodation;
  const difference =
    current == null ? null : Math.round((current - originalAccommodation) * 100) / 100;
  const approvedBookingLocked = input.status === "approved";
  const open = input.status === "new" || input.status === "in_review";
  const missing = current == null;
  const mismatch = current != null && Math.abs(current - originalAccommodation) >= 0.009;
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
    pmsPriceStatus: missing ? "missing" : "verified",
    customerReconfirmationNeeded: open && (mismatch || missing),
    approvedBookingLocked,
  };
}
