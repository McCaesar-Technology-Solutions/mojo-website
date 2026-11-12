/**
 * Website approval waits for a verified PMS confirmation, then commits
 * the website booking. The two databases cannot share one transaction.
 *
 * If PMS confirms and the website commit does not finish, the enquiry stays
 * open and is marked pms_confirmed_awaiting_website. Retry confirms again
 * (PMS confirm is idempotent for confirmed and pre_arrival) and commits the
 * website booking once. Decline will not close that enquiry, and this code
 * does not cancel the PMS stay.
 *
 * An enquiry that is already approved only retries PMS confirm. That retry
 * does not insert another booking.
 */

export type ApprovalPlan = "confirm_then_approve" | "confirm_only" | "closed";
export type DeclinePlan =
  "decline_then_release" | "release_only" | "closed" | "reconcile_confirmed";

export const PMS_CONFIRM_RETRY_MESSAGE =
  "PMS confirmation did not finish. Nothing was approved. Approve again to retry.";

export const PMS_CONFIRM_RECONCILE_MESSAGE =
  "The PMS reservation cannot be confirmed. Nothing was approved. Reconcile it on the front desk.";

export const PMS_CONFIRM_MISSING_MESSAGE =
  "No PMS reservation exists for this enquiry. Nothing was approved.";

export const PMS_UNCONFIGURED_MESSAGE = "PMS sync is not configured. Nothing was approved.";

export const PMS_UNMAPPED_MESSAGE = "This listing is not linked in the PMS. Nothing was approved.";

export const PMS_WEBSITE_COMMIT_RETRY_MESSAGE =
  "The PMS stay is confirmed, but the website booking was not saved. Approve again to retry the website booking. The PMS reservation was not cancelled.";

export const PMS_DECLINE_RETRY_MESSAGE =
  "The enquiry is declined on the website. The PMS hold was not released. Decline again to retry.";

export const PMS_DECLINE_CONFIRMED_MESSAGE =
  "The PMS stay is already confirmed, so it was not cancelled. The website enquiry is still open. Approve again to save the website booking, or cancel the stay on the front desk first.";

export const PMS_CLOSE_UNCERTAIN_MESSAGE =
  "The PMS reservation could not be verified. The enquiry was not declined or expired.";

/** Statuses that mean the stay is no longer a releasable website hold. */
const PMS_COMMITTED_STATUSES = new Set([
  "confirmed",
  "pre_arrival",
  "checked_in",
  "checkout_in_progress",
  "overstay",
  "dispute_hold",
]);

/** Statuses decline may release or that are already released. no_show is decided from the hold. */
const PMS_UNCONFIRMED_STATUSES = new Set(["inquiry", "provisional", "cancelled", "released"]);

export type PmsStayLookup =
  | { verified: false; reason: "unconfigured" | "unavailable" }
  | { verified: true; found: false }
  | {
      verified: true;
      found: true;
      reservationId: string;
      status: string;
      inventoryClear?: boolean;
    };

export type EnquiryCloseDecision = "allow" | "release_hold" | "block_confirmed" | "block_uncertain";

/**
 * Decline and expiry may proceed only when the PMS row is verified absent
 * or still an unconfirmed hold. A missing website marker is not evidence.
 * There is no application writer that sets enquiry status to expired;
 * a future expiry job must use this same decision.
 */
export function enquiryCloseDecision(lookup: PmsStayLookup): EnquiryCloseDecision {
  if (!lookup.verified) return "block_uncertain";
  if (!lookup.found) return "allow";
  if (PMS_COMMITTED_STATUSES.has(lookup.status)) return "block_confirmed";
  if (lookup.status === "no_show") {
    return lookup.inventoryClear === true ? "allow" : "release_hold";
  }
  if (PMS_UNCONFIRMED_STATUSES.has(lookup.status)) return "allow";
  return "block_uncertain";
}

/** Stored on enquiries.pms_sync_error. Sync ignores it once pms_reservation_id is set. */
export const PMS_CONFIRM_PENDING = "confirm_pending";
export const PMS_DECLINE_PENDING = "decline_pending";

/** PMS confirmed; website bookings row and booked block are not committed yet. */
export const PMS_CONFIRMED_AWAITING_WEBSITE = "pms_confirmed_awaiting_website";

/** Service role writes this only after the PMS listing match. SQL reads it. */
export function aggregateVerifiedMarker(reservationId: string) {
  return `aggregate_verified:${reservationId}`;
}

export function isAggregateVerified(
  syncError: string | null | undefined,
  reservationId: string | null | undefined,
) {
  return Boolean(reservationId) && syncError === aggregateVerifiedMarker(reservationId!);
}

export function planWebsiteApproval(status: string): ApprovalPlan {
  if (status === "approved") return "confirm_only";
  if (status === "declined" || status === "expired") return "closed";
  return "confirm_then_approve";
}

const RELEASE_CLEAR = new Set(["cancelled", "released"]);
const RELEASE_BLOCKING = new Set([
  "confirmed",
  "pre_arrival",
  "checked_in",
  "checkout_in_progress",
  "overstay",
  "dispute_hold",
]);

/**
 * Decline is verified only when the PMS reservation is gone or no longer blocking.
 * A lost response is reconciled from a later status lookup. An active no-show
 * hold is not clear until inventoryClear is true.
 */
export function reconcileEnquiryRelease(input: {
  linked: boolean;
  transport: "ok" | "timeout" | "unconfigured" | "rejected";
  cancelCode?: string;
  lookupStatus?: string | null;
  lookupFailed?: boolean;
  inventoryClear?: boolean;
}): { action: "verified" } | { action: "stop"; message: string } {
  if (!input.linked && (input.transport === "unconfigured" || input.cancelCode === "NOT_FOUND")) {
    return { action: "verified" };
  }
  if (input.transport === "unconfigured" || input.lookupFailed) {
    return { action: "stop", message: PMS_CLOSE_UNCERTAIN_MESSAGE };
  }
  if (input.transport === "rejected") {
    if (input.cancelCode === "NOT_FOUND") return { action: "verified" };
    if (input.cancelCode === "INVALID_STATUS") {
      return { action: "stop", message: PMS_DECLINE_CONFIRMED_MESSAGE };
    }
    return { action: "stop", message: PMS_DECLINE_RETRY_MESSAGE };
  }
  const status = input.lookupStatus ?? (input.transport === "ok" ? "cancelled" : null);
  if (status === "no_show") {
    return input.inventoryClear === true
      ? { action: "verified" }
      : { action: "stop", message: PMS_DECLINE_RETRY_MESSAGE };
  }
  if (input.inventoryClear === true && status && RELEASE_CLEAR.has(status)) {
    return { action: "verified" };
  }
  if (
    status &&
    RELEASE_CLEAR.has(status) &&
    input.transport === "ok" &&
    input.inventoryClear !== false
  ) {
    return { action: "verified" };
  }
  if (status && RELEASE_BLOCKING.has(status)) {
    return { action: "stop", message: PMS_DECLINE_CONFIRMED_MESSAGE };
  }
  return { action: "stop", message: PMS_DECLINE_RETRY_MESSAGE };
}

export function planWebsiteDecline(status: string, pmsSyncError?: string | null): DeclinePlan {
  if (status !== "approved" && status !== "declined" && status !== "expired") {
    if (
      pmsSyncError === PMS_CONFIRMED_AWAITING_WEBSITE ||
      (pmsSyncError?.startsWith("aggregate_verified:") ?? false)
    ) {
      return "reconcile_confirmed";
    }
  }
  if (status === "declined") return "release_only";
  if (status === "approved" || status === "expired") return "closed";
  return "decline_then_release";
}

export function isEnquiryAlreadyApprovedError(message: string) {
  return /enquiry already closed/i.test(message);
}

export function mojoApprovalErrorMessage(message: string) {
  if (/dates unavailable/i.test(message)) return "Those dates are not available.";
  if (/no pricing/i.test(message)) return "This property has no pricing.";
  if (/not authorized/i.test(message)) return "Not authorized to approve this enquiry.";
  if (/not found/i.test(message)) return "Enquiry not found.";
  return "Website approval failed.";
}

export function syncBlockMessage(code: string | undefined) {
  if (!code) return "PMS sync failed. Nothing was approved. Try again.";
  if (code === "UNCONFIGURED") return PMS_UNCONFIGURED_MESSAGE;
  if (code === "UNMAPPED") return PMS_UNMAPPED_MESSAGE;
  if (code === "IN_PROGRESS") return "PMS sync is already running for this enquiry. Try again.";
  if (code === "ROOM_UNAVAILABLE")
    return "The PMS has no room for those dates. Nothing was approved.";
  return "PMS sync failed. Nothing was approved. Try again.";
}

export type ConfirmDisposition = "ok" | "retry" | "reconcile" | "block";

/**
 * A missing reservation, an unconfigured PMS, or an unmapped listing is not
 * a successful confirmation. skipped is ignored: callers must not treat it
 * as success.
 */
export function pmsConfirmFailure(code: string | undefined, skipped?: boolean): ConfirmDisposition {
  if (
    skipped ||
    code === "NOT_FOUND" ||
    code === "UNCONFIGURED" ||
    code === "UNMAPPED" ||
    code === "INVALID_ROOM" ||
    code === "HOTEL_MISMATCH"
  ) {
    return "block";
  }
  if (!code) return "ok";
  if (code === "INVALID_STATUS") return "reconcile";
  return "retry";
}

export function confirmFailureMessage(disposition: ConfirmDisposition) {
  if (disposition === "reconcile") return PMS_CONFIRM_RECONCILE_MESSAGE;
  if (disposition === "block") return PMS_CONFIRM_MISSING_MESSAGE;
  return PMS_CONFIRM_RETRY_MESSAGE;
}

export type ApprovalEffect = "none" | "commit_website" | "retry_confirm_only";

/**
 * Whether this attempt may insert a website booking and booked block.
 * commit_website runs only after PMS confirm returned a reservation id.
 */
export function approvalEffect(input: {
  status: string;
  syncCode?: string;
  syncReservationId?: string | null;
  confirmCode?: string;
  confirmSkipped?: boolean;
  confirmReservationId?: string | null;
  websiteCommit?: "not_run" | "ok" | "already_closed" | "failed";
}): { effect: ApprovalEffect; message?: string } {
  const plan = planWebsiteApproval(input.status);
  if (plan === "closed") {
    return { effect: "none", message: "This enquiry is already closed." };
  }
  if (plan === "confirm_only") {
    const disposition = pmsConfirmFailure(input.confirmCode, input.confirmSkipped);
    if (disposition === "ok" && input.confirmReservationId) {
      return { effect: "retry_confirm_only" };
    }
    if (disposition === "block" && input.confirmCode === "UNCONFIGURED") {
      return { effect: "none", message: PMS_UNCONFIGURED_MESSAGE };
    }
    return { effect: "none", message: confirmFailureMessage(disposition) };
  }

  if (!input.syncReservationId) {
    return { effect: "none", message: syncBlockMessage(input.syncCode) };
  }
  const disposition = pmsConfirmFailure(input.confirmCode, input.confirmSkipped);
  if (disposition !== "ok" || !input.confirmReservationId) {
    if (input.confirmCode === "UNCONFIGURED") {
      return { effect: "none", message: PMS_UNCONFIGURED_MESSAGE };
    }
    if (input.confirmCode === "UNMAPPED") {
      return { effect: "none", message: PMS_UNMAPPED_MESSAGE };
    }
    return {
      effect: "none",
      message: confirmFailureMessage(disposition === "ok" ? "block" : disposition),
    };
  }
  if (input.websiteCommit === "failed") {
    return { effect: "none", message: PMS_WEBSITE_COMMIT_RETRY_MESSAGE };
  }
  return { effect: "commit_website" };
}
