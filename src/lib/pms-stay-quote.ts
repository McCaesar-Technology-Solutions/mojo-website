export const PMS_STAY_QUOTE_CURRENCY = "GHS" as const;

export type PmsStayRateType = "nightly" | "weekly" | "monthly";

export type PmsStayQuote = {
  currency: typeof PMS_STAY_QUOTE_CURRENCY;
  propertyId: string;
  hotelId: string;
  categoryId: string;
  checkIn: string;
  checkOut: string;
  quantity: 1;
  nights: number;
  rateType: PmsStayRateType;
  rateBasisLabel: string;
  nightlyRate: number;
  weeklyRate: number;
  monthlyRate: number;
  accommodationSubtotal: number;
  cleaningFee: 0;
  websiteServiceFee: 0;
  payableTotalKnown: false;
  taxesUnresolved: true;
  taxDisclosure: string;
  inventoryHeld: false;
  issuedAt: string;
  expiresAt: string;
  fingerprint: string;
};

export type AcceptedPmsStayQuote = {
  checkIn: string;
  checkOut: string;
  propertyId: string;
  hotelId: string;
  categoryId: string;
  quantity: 1;
  rateType: PmsStayRateType;
  nightlyRate: number;
  weeklyRate: number;
  monthlyRate: number;
  total: number;
  fingerprint: string;
  expiresAt: string;
  sourceUpdatedAt: string;
};

function moneyToken(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

/** Canonical string must match PMS `websiteStayQuoteCanonical`. This is a signature, not a stay calculator. */
export function pmsStayQuoteCanonical(input: {
  propertyId: string;
  hotelId: string;
  categoryId: string;
  checkIn: string;
  checkOut: string;
  quantity: number;
  rateType: PmsStayRateType;
  nightlyRate: number;
  weeklyRate: number;
  monthlyRate: number;
  accommodationSubtotal: number;
  currency: "GHS";
}): string {
  return [
    input.propertyId,
    input.hotelId,
    input.categoryId,
    input.checkIn,
    input.checkOut,
    String(input.quantity),
    input.rateType,
    moneyToken(input.nightlyRate),
    moneyToken(input.weeklyRate),
    moneyToken(input.monthlyRate),
    moneyToken(input.accommodationSubtotal),
    input.currency,
  ].join("|");
}

export function parsePmsStayQuote(raw: unknown): PmsStayQuote | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  if (body.currency !== PMS_STAY_QUOTE_CURRENCY) return null;
  if (body.quantity !== 1) return null;
  if (body.inventoryHeld !== false) return null;
  if (body.cleaningFee !== 0 || body.websiteServiceFee !== 0) return null;
  if (
    typeof body.accommodationSubtotal !== "number" ||
    !Number.isFinite(body.accommodationSubtotal)
  ) {
    return null;
  }
  if (body.rateType !== "nightly" && body.rateType !== "weekly" && body.rateType !== "monthly") {
    return null;
  }
  if (
    typeof body.propertyId !== "string" ||
    typeof body.hotelId !== "string" ||
    typeof body.categoryId !== "string" ||
    typeof body.checkIn !== "string" ||
    typeof body.checkOut !== "string" ||
    typeof body.fingerprint !== "string" ||
    typeof body.expiresAt !== "string"
  ) {
    return null;
  }
  return {
    currency: PMS_STAY_QUOTE_CURRENCY,
    propertyId: body.propertyId,
    hotelId: body.hotelId,
    categoryId: body.categoryId,
    checkIn: body.checkIn,
    checkOut: body.checkOut,
    quantity: 1,
    nights: Number(body.nights),
    rateType: body.rateType,
    rateBasisLabel: String(body.rateBasisLabel ?? body.rateType),
    nightlyRate: Number(body.nightlyRate),
    weeklyRate: Number(body.weeklyRate),
    monthlyRate: Number(body.monthlyRate),
    accommodationSubtotal: Math.round(Number(body.accommodationSubtotal) * 100) / 100,
    cleaningFee: 0,
    websiteServiceFee: 0,
    payableTotalKnown: false,
    taxesUnresolved: true,
    taxDisclosure: String(body.taxDisclosure ?? ""),
    inventoryHeld: false,
    issuedAt: String(body.issuedAt ?? ""),
    expiresAt: body.expiresAt,
    fingerprint: body.fingerprint,
  };
}

export function pmsStayQuoteIsExpired(quote: { expiresAt: string }, now = new Date()): boolean {
  const expires = Date.parse(quote.expiresAt);
  return !Number.isFinite(expires) || expires <= now.getTime();
}

export function acceptedFromPmsStayQuote(
  quote: PmsStayQuote,
  sourceUpdatedAt: string,
): AcceptedPmsStayQuote {
  return {
    checkIn: quote.checkIn,
    checkOut: quote.checkOut,
    propertyId: quote.propertyId,
    hotelId: quote.hotelId,
    categoryId: quote.categoryId,
    quantity: 1,
    rateType: quote.rateType,
    nightlyRate: quote.nightlyRate,
    weeklyRate: quote.weeklyRate,
    monthlyRate: quote.monthlyRate,
    total: quote.accommodationSubtotal,
    fingerprint: quote.fingerprint,
    expiresAt: quote.expiresAt,
    sourceUpdatedAt,
  };
}

export function pmsStayQuotesAlign(
  displayed: AcceptedPmsStayQuote,
  current: PmsStayQuote,
): boolean {
  return (
    displayed.propertyId === current.propertyId &&
    displayed.hotelId === current.hotelId &&
    displayed.categoryId === current.categoryId &&
    displayed.checkIn === current.checkIn &&
    displayed.checkOut === current.checkOut &&
    displayed.quantity === current.quantity &&
    displayed.rateType === current.rateType &&
    displayed.fingerprint === current.fingerprint &&
    Math.abs(displayed.nightlyRate - current.nightlyRate) < 0.009 &&
    Math.abs(displayed.weeklyRate - current.weeklyRate) < 0.009 &&
    Math.abs(displayed.monthlyRate - current.monthlyRate) < 0.009 &&
    Math.abs(displayed.total - current.accommodationSubtotal) < 0.009 &&
    current.currency === PMS_STAY_QUOTE_CURRENCY
  );
}
