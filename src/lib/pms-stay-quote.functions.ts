import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { fetchStayQuoteFromPms } from "@/lib/pms";
import { requireServiceSupabase } from "@/lib/supabase/server";
import type { WebsitePricingSettings } from "@/lib/listing-display-price";
import { QUOTE_UNAVAILABLE_MESSAGE } from "@/lib/enquiry-quote-identity";
import { mapPmsQuoteErrorForGuest } from "@/lib/pms-stay-quote";
import { resolvePmsStayQuoteAccess } from "@/lib/pms-stay-quote-access";

const schema = z.object({
  propertyId: z.string().uuid(),
  checkIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  checkOut: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  audience: z.enum(["guest", "staff"]).optional(),
  /** Required when audience is staff. Verified against profiles.role = admin. */
  accessToken: z.string().min(20).optional(),
  /** Explicit guest rate plan. Omit for non-annual channel heuristics. */
  rateType: z.enum(["nightly", "weekly", "monthly", "annual"]).optional(),
});

async function verifyAdminAccessToken(accessToken: string | undefined): Promise<boolean> {
  if (!accessToken) return false;
  const supabase = requireServiceSupabase();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(accessToken);
  if (error || !user) return false;
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  return profile?.role === "admin";
}

export const getPmsStayQuoteFn = createServerFn({ method: "POST" })
  .validator(schema)
  .handler(async ({ data }) => {
    const supabase = requireServiceSupabase();
    const { data: settings } = await supabase
      .from("website_pricing_settings")
      .select("new_enquiry_quote_source, public_listing_price_source")
      .eq("id", 1)
      .maybeSingle();

    const adminVerified =
      data.audience === "staff" ? await verifyAdminAccessToken(data.accessToken) : false;
    const access = resolvePmsStayQuoteAccess({
      audience: data.audience,
      settings: settings as WebsitePricingSettings | null,
      adminVerified,
    });
    if (!access.ok) {
      return {
        ok: false as const,
        code: access.code,
        error: access.error,
      };
    }

    if (data.checkOut <= data.checkIn) {
      return {
        ok: false as const,
        code: "INVALID_DATES",
        error: "Check-out must be after check-in.",
      };
    }
    const quoted = await fetchStayQuoteFromPms({
      propertyId: data.propertyId,
      checkIn: data.checkIn,
      checkOut: data.checkOut,
      quantity: 1,
      rateType: data.rateType,
    });
    if (!quoted.ok) {
      const guestError =
        access.audience === "guest"
          ? mapPmsQuoteErrorForGuest(quoted.code, QUOTE_UNAVAILABLE_MESSAGE)
          : quoted.code === "UNCONFIGURED"
            ? QUOTE_UNAVAILABLE_MESSAGE
            : quoted.error;
      return {
        ok: false as const,
        code: quoted.code,
        error: guestError,
      };
    }
    if (quoted.quote.propertyId !== data.propertyId) {
      return { ok: false as const, code: "INVALID_QUOTE", error: QUOTE_UNAVAILABLE_MESSAGE };
    }
    return { ok: true as const, quote: quoted.quote };
  });
