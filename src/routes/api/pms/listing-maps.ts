import { createFileRoute } from "@tanstack/react-router";
import { requireServiceSupabase } from "@/lib/supabase/server";
import { authorizePms, expectedPmsTenant } from "@/lib/pms-authorize";
import {
  decideListingMapSync,
  parseListingMapSync,
  type ListingMapRow,
} from "@/lib/listing-category-sync";
import { decideListingPricingSync, parseListingPricing } from "@/lib/listing-pricing-sync";

function mapRpcFailure(message: string | undefined): {
  status: number;
  error: string;
  code: string;
} {
  const text = message ?? "";
  if (text.includes("LISTING_NOT_FOUND")) {
    return { status: 404, error: "Property not found.", code: "NOT_FOUND" };
  }
  if (text.includes("LISTING_MAP_DUPLICATE")) {
    return {
      status: 409,
      error: "That PMS category is already mapped to another listing.",
      code: "DUPLICATE_CATEGORY",
    };
  }
  if (text.includes("LISTING_MAP_INVALID")) {
    return { status: 400, error: "Invalid category mapping.", code: "INVALID" };
  }
  if (text.includes("LISTING_PRICE_UNMAPPED")) {
    return {
      status: 409,
      error: "Unmapped listings cannot publish PMS pricing.",
      code: "UNMAPPED",
    };
  }
  if (text.includes("LISTING_PRICE_CATEGORY")) {
    return {
      status: 409,
      error: "Pricing hotel or category does not match the listing map.",
      code: "CATEGORY_MISMATCH",
    };
  }
  if (text.includes("LISTING_PRICE_CURRENCY")) {
    return { status: 400, error: "Currency must be GHS.", code: "INVALID_CURRENCY" };
  }
  if (text.includes("LISTING_PRICE_INVALID")) {
    return { status: 400, error: "Invalid pricing payload.", code: "INVALID_PRICE" };
  }
  return { status: 500, error: "Listing map upsert failed.", code: "UPSERT_FAILED" };
}

export const Route = createFileRoute("/api/pms/listing-maps")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!authorizePms(request)) {
          return Response.json({ error: "Unauthorized" }, { status: 401 });
        }

        let raw: unknown;
        try {
          raw = await request.json();
        } catch {
          return Response.json({ error: "Invalid JSON." }, { status: 400 });
        }

        const parsed = parseListingMapSync(raw);
        if ("error" in parsed) {
          return Response.json({ error: parsed.error, code: parsed.code }, { status: 400 });
        }

        const pricingRaw =
          parsed.active && raw && typeof raw === "object" && "pricing" in raw
            ? (raw as { pricing?: unknown }).pricing
            : undefined;
        const pricingParsed =
          pricingRaw == null
            ? null
            : parseListingPricing({
                tenant: parsed.tenant,
                propertyId: parsed.propertyId,
                hotelId: parsed.hotelId,
                categoryId: parsed.categoryId,
                ...(typeof pricingRaw === "object" && pricingRaw ? pricingRaw : {}),
              });
        if (pricingParsed && "error" in pricingParsed) {
          return Response.json(
            { error: pricingParsed.error, code: pricingParsed.code },
            { status: 400 },
          );
        }

        const supabase = requireServiceSupabase();
        let occupyingPropertyId: string | null = null;
        if (parsed.active && parsed.hotelId && parsed.categoryId) {
          const { data: occupying } = await supabase
            .from("listing_category_maps")
            .select("property_id")
            .eq("pms_hotel_id", parsed.hotelId)
            .eq("pms_category_id", parsed.categoryId)
            .neq("property_id", parsed.propertyId)
            .maybeSingle();
          occupyingPropertyId = occupying?.property_id ?? null;
        }

        const { data: existing } = await supabase
          .from("listing_category_maps")
          .select("property_id, pms_hotel_id, pms_category_id")
          .eq("property_id", parsed.propertyId)
          .maybeSingle();

        const decision = decideListingMapSync({
          expectedTenant: expectedPmsTenant(),
          payload: parsed,
          existingByProperty: (existing as ListingMapRow | null) ?? null,
          occupyingPropertyId,
        });

        if (!decision.ok) {
          const status = decision.code === "DEMO_ISOLATION" ? 403 : 409;
          return Response.json({ error: decision.error, code: decision.code }, { status });
        }

        const { data, error } =
          decision.action === "clear"
            ? await supabase.rpc("upsert_listing_category_map", {
                p_property_id: parsed.propertyId,
                p_active: false,
              })
            : await supabase.rpc("upsert_listing_category_map", {
                p_property_id: parsed.propertyId,
                p_active: true,
                p_hotel_id: decision.hotelId,
                p_category_id: decision.categoryId,
                p_category_name: decision.categoryName,
                p_sellable_unit_count: decision.sellableUnitCount,
                p_capacity_verified: decision.capacityVerified,
              });

        if (error) {
          console.error(
            JSON.stringify({
              level: "error",
              event: "pms.listing_map.upsert_failed",
              propertyId: parsed.propertyId,
              code: error.code ?? null,
            }),
          );
          const mapped = mapRpcFailure(error.message);
          return Response.json(
            { error: mapped.error, code: mapped.code },
            { status: mapped.status },
          );
        }

        const result = data as { ok?: boolean; outcome?: string; propertyId?: string } | null;
        let pricingOutcome: string | null = null;
        if (decision.action !== "clear" && pricingParsed && !("error" in pricingParsed)) {
          const { data: mapped } = await supabase
            .from("listing_category_maps")
            .select("pms_hotel_id, pms_category_id")
            .eq("property_id", parsed.propertyId)
            .maybeSingle();
          const { data: existingPrice } = await supabase
            .from("listing_pms_prices")
            .select(
              "property_id, pms_hotel_id, pms_category_id, currency, nightly_rate, weekly_rate, monthly_rate, annual_rate, pricing_verified, source_updated_at",
            )
            .eq("property_id", parsed.propertyId)
            .maybeSingle();
          const priceDecision = decideListingPricingSync({
            expectedTenant: expectedPmsTenant(),
            payload: pricingParsed,
            mapped: mapped ?? null,
            existing: existingPrice ?? null,
          });
          if (!priceDecision.ok) {
            const status = priceDecision.code === "DEMO_ISOLATION" ? 403 : 409;
            return Response.json(
              { error: priceDecision.error, code: priceDecision.code },
              { status },
            );
          }
          if (priceDecision.action === "unchanged") {
            pricingOutcome = "unchanged";
          } else {
            const priced = await supabase.rpc("upsert_listing_pms_price", {
              p_property_id: pricingParsed.propertyId,
              p_hotel_id: pricingParsed.hotelId,
              p_category_id: pricingParsed.categoryId,
              p_currency: pricingParsed.currency,
              p_nightly_rate: pricingParsed.nightlyRate,
              p_weekly_rate: pricingParsed.weeklyRate,
              p_monthly_rate: pricingParsed.monthlyRate,
              p_source_updated_at: pricingParsed.sourceUpdatedAt,
              p_annual_rate: pricingParsed.annualRate,
            });
            if (priced.error) {
              const mappedError = mapRpcFailure(priced.error.message);
              return Response.json(
                { error: mappedError.error, code: mappedError.code },
                { status: mappedError.status },
              );
            }
            pricingOutcome = (priced.data as { outcome?: string } | null)?.outcome ?? "upserted";
          }
        }
        return Response.json({
          ok: true,
          propertyId: result?.propertyId ?? parsed.propertyId,
          outcome: result?.outcome ?? decision.action,
          pricingOutcome,
        });
      },
    },
  },
});
