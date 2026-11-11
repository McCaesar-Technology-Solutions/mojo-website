/**
 * Website booking cancel waits until the PMS reservation is no longer
 * inventory-blocking. Enquiry decline is a separate path.
 * Occupancy cache rows are not deleted here. The PMS push recomputes them
 * after the reservation transition. A failed push leaves the previous blocks.
 */

const CLEAR = new Set(["cancelled", "released"]);
const STILL_BLOCKING = new Set([
  "inquiry",
  "provisional",
  "confirmed",
  "pre_arrival",
  "checked_in",
  "checkout_in_progress",
  "overstay",
  "dispute_hold",
]);

export const PMS_CANCEL_RETRY_MESSAGE =
  "The PMS reservation is still active. The website booking was not cancelled. Try again.";

export const PMS_CANCEL_UNAVAILABLE_MESSAGE =
  "The PMS reservation could not be verified. The website booking was not cancelled.";

export const PMS_CANCEL_BLOCKED_MESSAGE =
  "This PMS stay can no longer be cancelled from the website. The website booking was not cancelled.";

export type CancelReconcile = { action: "commit_website" } | { action: "stop"; message: string };

export function reconcileBookingCancel(input: {
  linked: boolean;
  transport: "ok" | "timeout" | "unconfigured" | "rejected";
  cancelCode?: string;
  lookupStatus?: string | null;
  lookupFailed?: boolean;
  /** True only after PMS confirms the reservation no longer blocks occupancy. */
  inventoryClear?: boolean;
}): CancelReconcile {
  if (!input.linked) return { action: "commit_website" };

  if (input.transport === "unconfigured" || input.lookupFailed) {
    return { action: "stop", message: PMS_CANCEL_UNAVAILABLE_MESSAGE };
  }

  if (input.transport === "rejected") {
    if (input.cancelCode === "NOT_FOUND") return { action: "commit_website" };
    if (input.cancelCode === "INVALID_STATUS") {
      return { action: "stop", message: PMS_CANCEL_BLOCKED_MESSAGE };
    }
    return { action: "stop", message: PMS_CANCEL_RETRY_MESSAGE };
  }

  const status = input.lookupStatus ?? (input.transport === "ok" ? "cancelled" : null);
  if (status === "no_show") {
    return input.inventoryClear === true
      ? { action: "commit_website" }
      : { action: "stop", message: PMS_CANCEL_RETRY_MESSAGE };
  }
  if (status && CLEAR.has(status)) return { action: "commit_website" };
  if (input.inventoryClear === true && (status === "cancelled" || status === "released")) {
    return { action: "commit_website" };
  }
  if (status && STILL_BLOCKING.has(status)) {
    return { action: "stop", message: PMS_CANCEL_RETRY_MESSAGE };
  }
  return { action: "stop", message: PMS_CANCEL_UNAVAILABLE_MESSAGE };
}
