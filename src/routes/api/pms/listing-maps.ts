import { createFileRoute } from "@tanstack/react-router";
import { requireServiceSupabase } from "@/lib/supabase/server";
import { authorizePms, expectedPmsTenant } from "@/lib/pms-authorize";
import {
  decideListingMapSync,
  parseListingMapSync,
  type ListingMapRow,
} from "@/lib/listing-category-sync";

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
        return Response.json({
          ok: true,
          propertyId: result?.propertyId ?? parsed.propertyId,
          outcome: result?.outcome ?? decision.action,
        });
      },
    },
  },
});
