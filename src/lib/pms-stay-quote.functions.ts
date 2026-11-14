import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { fetchStayQuoteFromPms } from "@/lib/pms";
import { requireServiceSupabase } from "@/lib/supabase/server";
import { customerPricingSource, type WebsitePricingSettings } from "@/lib/listing-display-price";
import { QUOTE_UNAVAILABLE_MESSAGE } from "@/lib/enquiry-quote-identity";

const schema = z.object({
  propertyId: z.string().uuid(),
  checkIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  checkOut: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  audience: z.enum(["guest", "staff"]).optional(),
});

export const getPmsStayQuoteFn = createServerFn({ method: "POST" })
  .validator(schema)
  .handler(async ({ data }) => {
    const supabase = requireServiceSupabase();
    const { data: settings } = await supabase
      .from("website_pricing_settings")
      .select("new_enquiry_quote_source, public_listing_price_source")
      .eq("id", 1)
      .maybeSingle();
    const source = customerPricingSource(settings as WebsitePricingSettings | null);
    if (data.audience !== "staff" && source !== "pms") {
      return { ok: false as const, code: "LEGACY", error: "PMS stay quotes are not active." };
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
    });
    if (!quoted.ok) {
      return {
        ok: false as const,
        code: quoted.code,
        error: quoted.code === "UNCONFIGURED" ? QUOTE_UNAVAILABLE_MESSAGE : quoted.error,
      };
    }
    if (quoted.quote.propertyId !== data.propertyId) {
      return { ok: false as const, code: "INVALID_QUOTE", error: QUOTE_UNAVAILABLE_MESSAGE };
    }
    return { ok: true as const, quote: quoted.quote };
  });
