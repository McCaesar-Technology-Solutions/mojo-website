import { publicReadError } from "@/lib/read-error";
import { z } from "zod";
import { getSupabase } from "@/lib/supabase/client";
import { submitEnquiryFn } from "@/lib/enquiries.functions";
import { buildCustomerStayQuote } from "@/lib/enquiry-quote-identity";
import type { EnquiryConfirmation } from "@/lib/enquiry-submission";
import type { Enquiry, EnquiryInput, Property } from "@/types/domain";

export const enquirySchema = z.object({
  property_id: z.string().uuid("Invalid property"),
  check_in: z.string().min(1),
  check_out: z.string().min(1),
  guests: z.number().int().min(1).max(20),
  full_name: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().min(7).max(40),
  notes: z.string().max(2000).optional(),
  website: z.string().max(0).optional(),
  quote_source_updated_at: z.string().optional(),
  accepted_nightly_rate: z.number().optional(),
  accepted_weekly_rate: z.number().optional(),
  accepted_monthly_rate: z.number().optional(),
  accepted_annual_rate: z.number().optional(),
  accepted_total: z.number().optional(),
  accepted_rate_basis: z.enum(["nightly", "weekly", "monthly", "annual"]).optional(),
  quote_fingerprint: z.string().optional(),
  quote_expires_at: z.string().optional(),
  quote_hotel_id: z.string().uuid().optional(),
  quote_category_id: z.string().uuid().optional(),
});

export type EnquiryFormValues = z.infer<typeof enquirySchema>;

export function buildEnquiryTotals(property: Property, checkIn: string, checkOut: string) {
  const display = property.listingDisplay ?? {
    kind: "legacy" as const,
    nightly: property.pricing?.nightly_rate ?? 0,
    cleaning: property.pricing?.cleaning_fee ?? 0,
    serviceRate: property.pricing?.service_fee_rate ?? 0.046875,
    original: property.pricing?.original_nightly_rate ?? null,
    currency: "GHS" as const,
  };
  return buildCustomerStayQuote(display, checkIn, checkOut);
}

export async function submitEnquiry(
  input: EnquiryInput,
  property: Property,
): Promise<{ enquiry: EnquiryConfirmation; source: "supabase" }> {
  const parsed = enquirySchema.parse({
    ...input,
    property_id: property.id,
  });
  if (parsed.website) {
    throw new Error("Spam detected");
  }

  const totals = buildEnquiryTotals(property, parsed.check_in, parsed.check_out);
  // PMS list display alone is not a stay quote. Guests submit with the accepted
  // signed quote fields; the server re-quotes. Do not block on client re-fetch.
  const hasAcceptedPmsStayQuote =
    parsed.accepted_total != null &&
    parsed.accepted_nightly_rate != null &&
    Boolean(parsed.accepted_rate_basis) &&
    Boolean(parsed.quote_fingerprint) &&
    Boolean(parsed.quote_hotel_id) &&
    Boolean(parsed.quote_category_id);
  if (totals.status !== "ready" && !hasAcceptedPmsStayQuote) {
    throw new Error(totals.error);
  }
  if (parsed.guests > property.max_guests) {
    throw new Error(`This stay allows up to ${property.max_guests} guests`);
  }

  const supabase = getSupabase();
  if (!supabase) {
    throw new Error("Booking is temporarily unavailable. Please try again shortly.");
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  // Insert and PMS sync run on the server for this submission only.
  // A failed PMS sync still returns the saved enquiry.
  const fallbackAccepted = totals.status === "ready" ? totals.accepted : null;
  const { enquiry } = await submitEnquiryFn({
    data: {
      property_id: property.id,
      check_in: parsed.check_in,
      check_out: parsed.check_out,
      guests: parsed.guests,
      full_name: parsed.full_name,
      email: parsed.email,
      phone: parsed.phone,
      notes: parsed.notes,
      website: parsed.website,
      quote_source_updated_at: parsed.quote_source_updated_at ?? fallbackAccepted?.sourceUpdatedAt,
      accepted_nightly_rate: parsed.accepted_nightly_rate ?? fallbackAccepted?.nightlyRate,
      accepted_weekly_rate: parsed.accepted_weekly_rate ?? fallbackAccepted?.weeklyRate,
      accepted_monthly_rate: parsed.accepted_monthly_rate ?? fallbackAccepted?.monthlyRate,
      accepted_annual_rate: parsed.accepted_annual_rate ?? fallbackAccepted?.annualRate,
      accepted_total: parsed.accepted_total ?? fallbackAccepted?.total,
      accepted_rate_basis: parsed.accepted_rate_basis ?? fallbackAccepted?.rateType,
      quote_fingerprint: parsed.quote_fingerprint ?? fallbackAccepted?.fingerprint,
      quote_expires_at: parsed.quote_expires_at ?? fallbackAccepted?.expiresAt,
      quote_hotel_id: parsed.quote_hotel_id ?? fallbackAccepted?.hotelId,
      quote_category_id: parsed.quote_category_id ?? fallbackAccepted?.categoryId,
      accessToken: session?.access_token,
    },
  });

  return { enquiry, source: "supabase" };
}

export async function listMyEnquiries(): Promise<Enquiry[]> {
  const supabase = getSupabase();
  if (!supabase) return [];

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await supabase
    .from("enquiries")
    .select("*, property:properties(*)")
    .or(`user_id.eq.${user.id},email.eq.${user.email}`)
    .order("created_at", { ascending: false });

  if (error) throw publicReadError();
  return (data ?? []) as Enquiry[];
}
