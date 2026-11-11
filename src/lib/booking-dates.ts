/**
 * A linked booking's dates change on the PMS reservation first.
 * The website row is updated only after those dates are verified.
 * The agreed price is not part of this decision. A retry sends the same dates.
 */

export const PMS_DATES_UNAVAILABLE_MESSAGE =
  "The PMS room is not available for those dates. The website booking was not changed.";

export const PMS_DATES_BLOCKED_MESSAGE =
  "This stay can no longer be rescheduled from the website. The website booking was not changed.";

export const PMS_DATES_RETRY_MESSAGE =
  "The PMS dates could not be verified. The website booking was not changed. Try the same dates again.";

export const PMS_DATES_INVALID_MESSAGE = "Check-out must be after check-in.";

export type DateReconcile = { action: "commit_website" } | { action: "stop"; message: string };

export function reconcileBookingDates(input: {
  linked: boolean;
  checkIn: string;
  checkOut: string;
  transport: "ok" | "timeout" | "unconfigured" | "rejected";
  cancelCode?: string;
  lookupCheckIn?: string | null;
  lookupCheckOut?: string | null;
  lookupStatus?: string | null;
  lookupFailed?: boolean;
}): DateReconcile {
  if (input.checkOut <= input.checkIn) {
    return { action: "stop", message: PMS_DATES_INVALID_MESSAGE };
  }
  if (!input.linked) return { action: "commit_website" };
  if (input.transport === "unconfigured" || input.lookupFailed) {
    return { action: "stop", message: PMS_DATES_RETRY_MESSAGE };
  }
  if (input.transport === "rejected") {
    if (input.cancelCode === "NOT_FOUND") return { action: "commit_website" };
    if (input.cancelCode === "INVALID_DATES") {
      return { action: "stop", message: PMS_DATES_INVALID_MESSAGE };
    }
    if (input.cancelCode === "ROOM_UNAVAILABLE") {
      return { action: "stop", message: PMS_DATES_UNAVAILABLE_MESSAGE };
    }
    if (input.cancelCode === "INVALID_STATUS") {
      return { action: "stop", message: PMS_DATES_BLOCKED_MESSAGE };
    }
    return { action: "stop", message: PMS_DATES_RETRY_MESSAGE };
  }

  const matches = input.lookupCheckIn === input.checkIn && input.lookupCheckOut === input.checkOut;
  if (!matches) return { action: "stop", message: PMS_DATES_RETRY_MESSAGE };
  return { action: "commit_website" };
}
