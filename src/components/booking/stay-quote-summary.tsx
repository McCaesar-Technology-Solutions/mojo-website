import { ghs } from "@/lib/format";
import type { CustomerStayQuote } from "@/lib/enquiry-quote-identity";

export function StayQuoteSummary({ quote }: { quote: CustomerStayQuote }) {
  if (quote.status === "invalid_dates") {
    return <p className="text-[0.875rem] text-brand-900/70">{quote.error}</p>;
  }
  if (quote.status === "unavailable" || quote.status === "pending") {
    return <p className="text-[0.875rem] text-brand-900/70">{quote.error}</p>;
  }

  return (
    <div className="space-y-2 text-[0.875rem] text-brand-900/70">
      <div className="flex justify-between">
        <span>
          {quote.source === "pms_stay"
            ? `${quote.nights} ${quote.nights === 1 ? "night" : "nights"} · ${quote.rateBasisLabel ?? "PMS stay quote"}`
            : `${ghs(quote.nightly)} × ${quote.nights} ${quote.nights === 1 ? "night" : "nights"}`}
        </span>
        <span className="tabular-nums">{ghs(quote.subtotal)}</span>
      </div>
      {quote.source === "legacy" ? (
        <>
          <div className="flex justify-between">
            <span>Cleaning fee</span>
            <span className="tabular-nums">{ghs(quote.nights > 0 ? quote.cleaning : 0)}</span>
          </div>
          <div className="flex justify-between">
            <span>Service fee</span>
            <span className="tabular-nums">{ghs(quote.serviceFee)}</span>
          </div>
        </>
      ) : (
        <p className="text-[0.8125rem] leading-relaxed text-brand-900/55">
          Accommodation only. Cleaning and website service fees are not added.
        </p>
      )}
      <div className="flex justify-between border-t border-brand-900/10 pt-3 text-[1rem] font-semibold text-brand-900">
        <span>{quote.payableTotalKnown ? "Total" : "Accommodation"}</span>
        <span className="tabular-nums">{ghs(quote.storedTotal)}</span>
      </div>
      {quote.taxDisclosure ? (
        <p className="text-[0.75rem] leading-relaxed text-brand-900/55">{quote.taxDisclosure}</p>
      ) : null}
    </div>
  );
}
