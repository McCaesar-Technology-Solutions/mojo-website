import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireServiceSupabase } from "@/lib/supabase/server";
import { syncEnquiryRecord } from "@/lib/pms-sync";
import {
  assertEnquiryQuantity,
  assertEnquiryStay,
  assertNotSpam,
  enquiryActorId,
  finishSavedEnquiry,
} from "@/lib/enquiry-submission";
import { resolveEnquiryCategory, type ListingCategoryMap } from "@/lib/listing-category";
import {
  decideAcceptedPmsQuote,
  QUOTE_EXPIRED_MESSAGE,
  QUOTE_STALE_MESSAGE,
  QUOTE_UNAVAILABLE_MESSAGE,
} from "@/lib/enquiry-quote-identity";
import type { AcceptedPmsStayQuote } from "@/lib/pms-stay-quote";
import { fetchStayQuoteFromPms, pmsSyncSecret } from "@/lib/pms";
import { pmsStayQuoteFingerprintMatches } from "@/lib/pms-stay-quote-sign";
import type { ListingPriceRow } from "@/lib/listing-pricing-sync";
import type { WebsitePricingSettings } from "@/lib/listing-display-price";
import { customerPricingSource } from "@/lib/listing-display-price";

const submitSchema = z.object({
  property_id: z.string().uuid(),
  check_in: z.string().min(1),
  check_out: z.string().min(1),
  guests: z.number().int().min(1).max(20),
  full_name: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().min(7).max(40),
  notes: z.string().max(2000).optional(),
  website: z.string().max(200).optional(),
  quantity: z.number().int().optional(),
  pms_category_id: z.string().uuid().optional(),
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
  accessToken: z.string().min(20).optional(),
});

/**
 * Creates the enquiry, then syncs that row only.
 * There is no enquiryId argument, so a caller cannot target another guest's enquiry.
 * accessToken is optional: anonymous Request to Book stays allowed.
 */
export const submitEnquiryFn = createServerFn({ method: "POST" })
  .validator(submitSchema)
  .handler(async ({ data }) => {
    assertNotSpam(data.website);
    const supabase = requireServiceSupabase();
    let verifiedUserId: string | null = null;

    if (data.accessToken) {
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser(data.accessToken);
      if (error || !user) {
        throw new Response("Unauthorized", { status: 401 });
      }
      verifiedUserId = user.id;
    }
    const userId = enquiryActorId(verifiedUserId);

    const { data: property, error: propertyError } = await supabase
      .from("properties")
      .select("id, status, max_guests")
      .eq("id", data.property_id)
      .maybeSingle();

    if (propertyError || !property || property.status !== "published") {
      throw new Error("This stay is not available to book.");
    }
    assertEnquiryStay(data.check_in, data.check_out, data.guests, property.max_guests);
    const quantity = assertEnquiryQuantity(data.quantity);

    const { data: mapRow, error: mapError } = await supabase
      .from("listing_category_maps")
      .select("property_id, pms_hotel_id, pms_category_id, unit_count")
      .eq("property_id", data.property_id)
      .maybeSingle();
    if (mapError) {
      throw new Error("Could not save enquiry.");
    }
    const category = resolveEnquiryCategory({
      propertyId: data.property_id,
      claimedCategoryId: data.pms_category_id,
      map: (mapRow as ListingCategoryMap | null) ?? null,
    });

    const { data: settings } = await supabase
      .from("website_pricing_settings")
      .select("new_enquiry_quote_source, public_listing_price_source")
      .eq("id", 1)
      .maybeSingle();
    const quoteSource = customerPricingSource(settings as WebsitePricingSettings | null);
    let quoteSourceUpdatedAt: string | null = null;
    let acceptedNightly: number | null = null;
    let acceptedWeekly: number | null = null;
    let acceptedMonthly: number | null = null;
    let acceptedAnnual: number | null = null;
    let acceptedStayTotal: number | null = null;
    let acceptedRateBasis: "nightly" | "weekly" | "monthly" | "annual" | null = null;
    let quoteFingerprint: string | null = null;
    let quoteExpiresAt: string | null = null;
    if (quoteSource === "pms" || quoteSource === "misconfigured") {
      const { data: pmsPrice } = await supabase
        .from("listing_pms_prices")
        .select(
          "property_id, pms_hotel_id, pms_category_id, currency, nightly_rate, weekly_rate, monthly_rate, annual_rate, pricing_verified, source_updated_at",
        )
        .eq("property_id", data.property_id)
        .maybeSingle();
      const listed = pmsPrice as ListingPriceRow | null;
      const quoted = await fetchStayQuoteFromPms({
        propertyId: data.property_id,
        checkIn: data.check_in,
        checkOut: data.check_out,
        quantity: 1,
        // Re-quote must use the guest's accepted plan (annual is never inferred).
        rateType: data.accepted_rate_basis,
      });
      if (!quoted.ok) {
        throw new Error(QUOTE_UNAVAILABLE_MESSAGE);
      }
      if (!pmsStayQuoteFingerprintMatches(quoted.quote, pmsSyncSecret())) {
        throw new Error(QUOTE_UNAVAILABLE_MESSAGE);
      }
      const displayed: AcceptedPmsStayQuote | null =
        data.quote_fingerprint &&
        data.accepted_total != null &&
        data.accepted_nightly_rate != null &&
        data.accepted_rate_basis &&
        data.quote_hotel_id &&
        data.quote_category_id
          ? {
              checkIn: data.check_in,
              checkOut: data.check_out,
              propertyId: data.property_id,
              hotelId: data.quote_hotel_id,
              categoryId: data.quote_category_id,
              quantity: 1,
              rateType: data.accepted_rate_basis,
              nightlyRate: data.accepted_nightly_rate,
              weeklyRate: data.accepted_weekly_rate ?? 0,
              monthlyRate: data.accepted_monthly_rate ?? 0,
              annualRate: data.accepted_annual_rate ?? 0,
              total: data.accepted_total,
              fingerprint: data.quote_fingerprint,
              expiresAt: data.quote_expires_at ?? quoted.quote.expiresAt,
              sourceUpdatedAt: data.quote_source_updated_at ?? listed?.source_updated_at ?? "",
            }
          : null;
      const decided = decideAcceptedPmsQuote({
        displayed,
        current: quoted.quote,
        checkIn: data.check_in,
        checkOut: data.check_out,
        propertyId: data.property_id,
      });
      if (!decided.ok) {
        if (decided.code === "STALE") throw new Error(QUOTE_STALE_MESSAGE);
        if (decided.code === "EXPIRED") throw new Error(QUOTE_EXPIRED_MESSAGE);
        if (decided.code === "INVALID_DATES") throw new Error(decided.error);
        throw new Error(QUOTE_UNAVAILABLE_MESSAGE);
      }
      quoteSourceUpdatedAt = listed?.source_updated_at ?? decided.quote.sourceUpdatedAt;
      acceptedNightly = decided.quote.nightlyRate;
      acceptedWeekly = decided.quote.weeklyRate;
      acceptedMonthly = decided.quote.monthlyRate;
      acceptedAnnual = decided.quote.annualRate;
      acceptedStayTotal = decided.quote.total;
      acceptedRateBasis = decided.quote.rateType;
      quoteFingerprint = decided.quote.fingerprint;
      quoteExpiresAt = decided.quote.expiresAt;
    }

    const { data: enquiry, error } = await supabase
      .from("enquiries")
      .insert({
        property_id: data.property_id,
        user_id: userId,
        check_in: data.check_in,
        check_out: data.check_out,
        guests: data.guests,
        quantity,
        pms_category_id: category.pms_category_id,
        full_name: data.full_name,
        email: data.email,
        phone: data.phone,
        notes: data.notes ?? null,
        nightly_rate: 0,
        cleaning_fee: 0,
        service_fee: 0,
        total: 0,
        currency: "GHS",
        status: "new",
        quote_source_updated_at: quoteSourceUpdatedAt,
        accepted_nightly_rate: acceptedNightly,
        accepted_weekly_rate: acceptedWeekly,
        accepted_monthly_rate: acceptedMonthly,
        accepted_annual_rate: acceptedAnnual,
        accepted_stay_total: acceptedStayTotal,
        accepted_rate_basis: acceptedRateBasis,
        quote_fingerprint: quoteFingerprint,
        quote_expires_at: quoteExpiresAt,
      })
      .select("*")
      .single();

    if (error || !enquiry) {
      const message = error?.message ?? "";
      if (message.includes("PMS quote is stale")) throw new Error(QUOTE_STALE_MESSAGE);
      if (message.includes("PMS quote is expired")) throw new Error(QUOTE_EXPIRED_MESSAGE);
      if (message.includes("PMS pricing unavailable")) throw new Error(QUOTE_UNAVAILABLE_MESSAGE);
      throw new Error("Could not save enquiry.");
    }

    return finishSavedEnquiry(
      enquiry,
      () => syncEnquiryRecord(enquiry.id, userId),
      (entry) => {
        console.error(
          JSON.stringify({
            level: "error",
            event: "pms.enquiry_sync.submit",
            enquiryId: entry.enquiryId,
            code: entry.code,
          }),
        );
      },
    );
  });
