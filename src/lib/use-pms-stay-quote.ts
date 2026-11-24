import { useEffect, useState } from "react";
import { getPmsStayQuoteFn } from "@/lib/pms-stay-quote.functions";
import { mapPmsQuoteErrorForGuest, type PmsStayQuote } from "@/lib/pms-stay-quote";
import type { ListingDisplay } from "@/types/domain";
import { rateTypeForQuoteRequest, type GuestRatePlan } from "@/lib/website-rate-plan";

export function usePmsStayQuote(input: {
  propertyId: string;
  display: ListingDisplay | undefined;
  checkIn: string;
  checkOut: string;
  ratePlan?: GuestRatePlan;
}) {
  const [quote, setQuote] = useState<PmsStayQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const pms = Boolean(input.propertyId) && input.display?.kind === "pms";
  const readyDates = Boolean(input.checkIn && input.checkOut && input.checkOut > input.checkIn);
  const rateType = rateTypeForQuoteRequest(input.ratePlan ?? "auto");

  useEffect(() => {
    if (!pms || !readyDates) {
      setQuote(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void getPmsStayQuoteFn({
      data: {
        propertyId: input.propertyId,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        ...(rateType ? { rateType } : {}),
      },
    })
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setQuote(result.quote);
          setError(null);
        } else {
          setQuote(null);
          setError(mapPmsQuoteErrorForGuest(result.code, result.error));
        }
      })
      .catch(() => {
        if (cancelled) return;
        setQuote(null);
        setError(
          "Accommodation pricing is unavailable for this stay. An unverified website price cannot be used.",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pms, readyDates, input.propertyId, input.checkIn, input.checkOut, rateType]);

  return { pmsStay: quote, pmsStayError: error, pmsStayLoading: loading };
}
