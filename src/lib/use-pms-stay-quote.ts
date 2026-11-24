import { useEffect, useState } from "react";
import { getPmsStayQuoteFn } from "@/lib/pms-stay-quote.functions";
import { mapPmsQuoteErrorForGuest, type PmsStayQuote } from "@/lib/pms-stay-quote";
import type { ListingDisplay } from "@/types/domain";

export function usePmsStayQuote(input: {
  propertyId: string;
  display: ListingDisplay | undefined;
  checkIn: string;
  checkOut: string;
}) {
  const [quote, setQuote] = useState<PmsStayQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const pms = Boolean(input.propertyId) && input.display?.kind === "pms";
  const readyDates = Boolean(input.checkIn && input.checkOut && input.checkOut > input.checkIn);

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
  }, [pms, readyDates, input.propertyId, input.checkIn, input.checkOut]);

  return { pmsStay: quote, pmsStayError: error, pmsStayLoading: loading };
}
