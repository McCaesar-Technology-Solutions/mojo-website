import type { PmsStayRateType } from "./pms-stay-quote.ts";

/** Anniversary one year after arrival. 29 February lands on 28 February in a non-leap year. */
export function annualBillingPeriodEnd(checkIn: string): string {
  const [year, month, day] = checkIn.split("-").map(Number);
  const next = new Date(Date.UTC(year + 1, month - 1, day));
  if (next.getUTCMonth() !== month - 1) return `${year + 1}-02-28`;
  const monthText = String(next.getUTCMonth() + 1).padStart(2, "0");
  const dayText = String(next.getUTCDate()).padStart(2, "0");
  return `${next.getUTCFullYear()}-${monthText}-${dayText}`;
}

export function isExactAnnualBillingPeriod(checkIn: string, checkOut: string): boolean {
  return Boolean(checkIn && checkOut && checkOut === annualBillingPeriodEnd(checkIn));
}

/**
 * Guest may request annual only when the category publishes an annual rate and
 * the stay is exactly one calendar-year billing period. Dates alone never force annual.
 */
export function guestMayRequestAnnual(input: {
  checkIn: string;
  checkOut: string;
  annualRate: number | null | undefined;
}): boolean {
  return (
    Number(input.annualRate ?? 0) > 0 && isExactAnnualBillingPeriod(input.checkIn, input.checkOut)
  );
}

export type GuestRatePlan = PmsStayRateType | "auto";

export function rateTypeForQuoteRequest(plan: GuestRatePlan): PmsStayRateType | undefined {
  return plan === "auto" ? undefined : plan;
}
