/** True when the guest already holds a signed PMS stay quote the server can re-verify. */
export function hasAcceptedPmsStayQuoteFields(input: {
  accepted_total?: number | null;
  accepted_nightly_rate?: number | null;
  accepted_rate_basis?: string | null;
  quote_fingerprint?: string | null;
  quote_hotel_id?: string | null;
  quote_category_id?: string | null;
}): boolean {
  return (
    input.accepted_total != null &&
    input.accepted_nightly_rate != null &&
    Boolean(input.accepted_rate_basis) &&
    Boolean(input.quote_fingerprint) &&
    Boolean(input.quote_hotel_id) &&
    Boolean(input.quote_category_id)
  );
}
