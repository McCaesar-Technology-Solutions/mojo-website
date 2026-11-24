import { parsePmsStayQuote, type PmsStayQuote } from "./pms-stay-quote.ts";
import { pmsStayQuoteFingerprintMatches } from "./pms-stay-quote-sign.ts";

const PMS_ORIGIN = () => (process.env.PMS_URL ?? "").replace(/\/$/, "");
const PMS_SECRET = () => process.env.PMS_SYNC_SECRET?.trim() ?? "";

export function isPmsConfigured() {
  return Boolean(PMS_ORIGIN() && PMS_SECRET().length >= 16);
}

export function pmsSyncSecret() {
  return PMS_SECRET();
}

async function pmsFetch(path: string, body: unknown) {
  if (!isPmsConfigured()) {
    return {
      ok: false as const,
      status: 503,
      code: "UNCONFIGURED",
      error: "PMS sync is not configured.",
    };
  }

  const response = await fetch(`${PMS_ORIGIN()}${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${PMS_SECRET()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const json = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    code?: string;
    reservationId?: string;
    status?: string;
    reused?: boolean;
    explainsListing?: boolean;
    checkIn?: string;
    checkOut?: string;
    inventoryClear?: boolean;
  };

  if (!response.ok) {
    return {
      ok: false as const,
      status: response.status,
      code: json.code ?? "PMS_ERROR",
      error: json.error ?? `PMS responded ${response.status}`,
    };
  }

  return {
    ok: true as const,
    reservationId: json.reservationId ?? null,
    status: json.status ?? null,
    reused: Boolean(json.reused),
    explainsListing: Boolean(json.explainsListing),
    checkIn: json.checkIn ?? null,
    checkOut: json.checkOut ?? null,
    inventoryClear: json.inventoryClear === true,
  };
}

export async function fetchStayQuoteFromPms(input: {
  propertyId: string;
  checkIn: string;
  checkOut: string;
  quantity?: number;
  /** Explicit rate plan. Annual must be requested; never inferred by the website. */
  rateType?: "nightly" | "weekly" | "monthly" | "annual";
}): Promise<
  { ok: true; quote: PmsStayQuote } | { ok: false; code: string; error: string; status: number }
> {
  if (!isPmsConfigured()) {
    return {
      ok: false,
      status: 503,
      code: "UNCONFIGURED",
      error: "PMS sync is not configured.",
    };
  }

  const response = await fetch(`${PMS_ORIGIN()}/api/website/quotes`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${PMS_SECRET()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      propertyId: input.propertyId,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      quantity: input.quantity ?? 1,
      ...(input.rateType ? { rateType: input.rateType } : {}),
    }),
  });
  const json = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    code?: string;
    quote?: unknown;
    inventoryHeld?: boolean;
  };
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      code: json.code ?? "PMS_ERROR",
      error: json.error ?? `PMS responded ${response.status}`,
    };
  }
  const quote = parsePmsStayQuote(json.quote);
  if (!quote || json.inventoryHeld === true) {
    return {
      ok: false,
      status: 422,
      code: "INVALID_QUOTE",
      error: "PMS returned an unusable stay quote.",
    };
  }
  if (!pmsStayQuoteFingerprintMatches(quote, PMS_SECRET())) {
    return {
      ok: false,
      status: 422,
      code: "INVALID_QUOTE",
      error: "PMS stay quote signature is invalid.",
    };
  }
  return { ok: true, quote };
}

export async function syncEnquiryToPms(input: {
  enquiryId: string;
  propertyId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  fullName: string;
  email: string;
  phone: string;
  notes?: string | null;
  /** Signed quote accepted on the website. Optional for legacy legacy-flag callers. */
  acceptedQuote?: {
    hotelId: string;
    categoryId: string;
    checkIn: string;
    checkOut: string;
    quantity: 1;
    rateType: "nightly" | "weekly" | "monthly" | "annual";
    nightlyRate: number;
    weeklyRate: number;
    monthlyRate: number;
    annualRate: number;
    accommodationSubtotal: number;
    fingerprint: string;
    expiresAt: string;
  } | null;
}) {
  const { acceptedQuote, ...rest } = input;
  return pmsFetch("/api/website/enquiries", {
    ...rest,
    ...(acceptedQuote ? { acceptedQuote } : {}),
  });
}

export async function confirmEnquiryInPms(enquiryId: string) {
  return pmsFetch("/api/website/enquiries/confirm", { enquiryId });
}

export async function declineEnquiryInPms(enquiryId: string) {
  return pmsFetch("/api/website/enquiries/decline", { enquiryId });
}

export async function cancelReservationInPms(enquiryId: string) {
  return pmsFetch("/api/website/enquiries/cancel", { enquiryId });
}

export async function rescheduleReservationInPms(
  enquiryId: string,
  checkIn: string,
  checkOut: string,
) {
  return pmsFetch("/api/website/enquiries/dates", { enquiryId, checkIn, checkOut });
}

/** Read-only. Does not confirm or cancel the PMS reservation. */
export async function lookupEnquiryInPms(
  enquiryId: string,
  stay?: { propertyId: string; checkIn: string; checkOut: string },
) {
  return pmsFetch("/api/website/enquiries/status", { enquiryId, ...stay });
}
