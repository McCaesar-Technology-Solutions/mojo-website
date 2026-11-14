import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PropertyCard } from "@/components/properties/property-card";
import { hydrateListingDisplays } from "@/lib/properties";
import { mapRow, type PropertyRow } from "@/lib/property-row";
import { getSupabase } from "@/lib/supabase/client";
import { useAuth } from "@/contexts/auth-context";
import type { Property } from "@/types/domain";

export const Route = createFileRoute("/account/wishlist")({
  head: () => ({ meta: [{ title: "Wishlist | MOJO Apartments" }] }),
  component: WishlistPage,
});

function WishlistPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<Property[]>([]);

  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase || !user) {
      setItems([]);
      return;
    }
    void supabase
      .from("wishlists")
      .select("property:properties(*, property_pricing(*), property_media(*))")
      .eq("user_id", user.id)
      .then(async ({ data }) => {
        const rows = (data ?? []) as unknown as { property: PropertyRow | Property | null }[];
        const mapped = rows
          .map((row) => row.property)
          .filter(Boolean)
          .map((property) =>
            property && "property_pricing" in property
              ? mapRow(property as PropertyRow)
              : (property as Property),
          );
        setItems(await hydrateListingDisplays(supabase, mapped));
      });
  }, [user]);

  return (
    <div>
      <h1 className="font-[family-name:var(--font-guest-display)] text-[clamp(1.75rem,4vw,2.25rem)] font-normal tracking-[-0.02em] text-brand-900">
        Wishlist
      </h1>
      <div className="mt-3 h-px w-12 bg-gold" aria-hidden />
      <p className="mt-4 text-[1.0625rem] text-brand-900/60">Saved stays for later.</p>
      {items.length === 0 ? (
        <p className="mt-8 text-[1rem] text-brand-900/50">
          Nothing saved yet.{" "}
          <Link
            to="/properties"
            className="font-medium text-royal underline decoration-gold/70 underline-offset-4"
          >
            Explore properties
          </Link>
        </p>
      ) : (
        <div className="mt-8 flex flex-col gap-6 md:gap-8">
          {items.map((p, i) => (
            <PropertyCard key={p.id} property={p} index={i} />
          ))}
        </div>
      )}
    </div>
  );
}
