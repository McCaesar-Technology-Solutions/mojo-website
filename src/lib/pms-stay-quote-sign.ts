import { createHmac, timingSafeEqual } from "node:crypto";
import { pmsStayQuoteCanonical, type PmsStayQuote } from "./pms-stay-quote.ts";

export function pmsStayQuoteFingerprintMatches(quote: PmsStayQuote, secret: string): boolean {
  if (!quote.fingerprint || !secret) return false;
  const expected = createHmac("sha256", secret)
    .update(
      pmsStayQuoteCanonical({
        propertyId: quote.propertyId,
        hotelId: quote.hotelId,
        categoryId: quote.categoryId,
        checkIn: quote.checkIn,
        checkOut: quote.checkOut,
        quantity: quote.quantity,
        rateType: quote.rateType,
        nightlyRate: quote.nightlyRate,
        weeklyRate: quote.weeklyRate,
        monthlyRate: quote.monthlyRate,
        annualRate: quote.annualRate,
        accommodationSubtotal: quote.accommodationSubtotal,
        currency: quote.currency,
      }),
    )
    .digest("hex");
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(quote.fingerprint, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
