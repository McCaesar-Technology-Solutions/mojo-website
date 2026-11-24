import type { PmsStayRateType } from "./pms-stay-quote.ts";

export type EnquiryAcceptedQuoteFields = {
  check_in: string;
  check_out: string;
  accepted_nightly_rate: number | null;
  accepted_weekly_rate: number | null;
  accepted_monthly_rate: number | null;
  accepted_annual_rate: number | null;
  accepted_stay_total: number | null;
  accepted_rate_basis: PmsStayRateType | null;
  quote_fingerprint: string | null;
  quote_expires_at: string | null;
  pms_category_id: string | null;
};

/**
 * Build the PMS acceptedQuote body from stored enquiry identity.
 * Website never recalculates accommodationSubtotal (including annual).
 */
export function buildAcceptedQuoteForPmsSync(input: {
  enquiry: EnquiryAcceptedQuoteFields;
  hotelId: string;
  categoryId: string;
}):
  | {
      hotelId: string;
      categoryId: string;
      checkIn: string;
      checkOut: string;
      quantity: 1;
      rateType: PmsStayRateType;
      nightlyRate: number;
      weeklyRate: number;
      monthlyRate: number;
      annualRate: number;
      accommodationSubtotal: number;
      fingerprint: string;
      expiresAt: string;
    }
  | null {
  const e = input.enquiry;
  if (
    e.accepted_nightly_rate == null ||
    e.accepted_stay_total == null ||
    !e.accepted_rate_basis ||
    !e.quote_fingerprint ||
    !e.quote_expires_at
  ) {
    return null;
  }
  if (input.categoryId !== (e.pms_category_id ?? input.categoryId)) {
    return null;
  }
  return {
    hotelId: input.hotelId,
    categoryId: input.categoryId,
    checkIn: e.check_in,
    checkOut: e.check_out,
    quantity: 1,
    rateType: e.accepted_rate_basis,
    nightlyRate: Number(e.accepted_nightly_rate),
    weeklyRate: Number(e.accepted_weekly_rate ?? 0),
    monthlyRate: Number(e.accepted_monthly_rate ?? 0),
    annualRate: Number(e.accepted_annual_rate ?? 0),
    accommodationSubtotal: Number(e.accepted_stay_total),
    fingerprint: e.quote_fingerprint,
    expiresAt: e.quote_expires_at,
  };
}
