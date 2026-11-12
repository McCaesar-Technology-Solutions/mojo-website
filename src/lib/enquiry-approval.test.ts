import assert from "node:assert/strict";
import test from "node:test";
import {
  PMS_CLOSE_UNCERTAIN_MESSAGE,
  PMS_CONFIRMED_AWAITING_WEBSITE,
  aggregateVerifiedMarker,
  isAggregateVerified,
  PMS_CONFIRM_MISSING_MESSAGE,
  PMS_CONFIRM_RECONCILE_MESSAGE,
  PMS_CONFIRM_RETRY_MESSAGE,
  PMS_DECLINE_CONFIRMED_MESSAGE,
  PMS_UNCONFIGURED_MESSAGE,
  PMS_UNMAPPED_MESSAGE,
  PMS_WEBSITE_COMMIT_RETRY_MESSAGE,
  approvalEffect,
  enquiryCloseDecision,
  isEnquiryAlreadyApprovedError,
  planWebsiteApproval,
  planWebsiteDecline,
  pmsConfirmFailure,
  reconcileEnquiryRelease,
  syncBlockMessage,
} from "./enquiry-approval.ts";

const confirmed = { confirmReservationId: "res-1", syncReservationId: "res-1" };

test("open enquiries confirm in PMS before the website booking", () => {
  assert.equal(planWebsiteApproval("new"), "confirm_then_approve");
  assert.equal(planWebsiteApproval("in_review"), "confirm_then_approve");
  assert.equal(
    approvalEffect({ status: "new", ...confirmed, websiteCommit: "not_run" }).effect,
    "commit_website",
  );
});

test("an approved enquiry only retries PMS confirm", () => {
  assert.equal(planWebsiteApproval("approved"), "confirm_only");
  assert.equal(approvalEffect({ status: "approved", ...confirmed }).effect, "retry_confirm_only");
});

test("declined and expired enquiries are not approved again", () => {
  assert.equal(planWebsiteApproval("declined"), "closed");
  assert.equal(planWebsiteApproval("expired"), "closed");
  assert.equal(approvalEffect({ status: "declined" }).effect, "none");
});

test("PMS unconfigured does not commit a website booking", () => {
  const outcome = approvalEffect({ status: "new", syncCode: "UNCONFIGURED" });
  assert.equal(outcome.effect, "none");
  assert.equal(outcome.message, PMS_UNCONFIGURED_MESSAGE);
  assert.equal(syncBlockMessage("UNCONFIGURED"), PMS_UNCONFIGURED_MESSAGE);
});

test("an unmapped listing does not commit a website booking", () => {
  const outcome = approvalEffect({
    status: "new",
    syncCode: "UNMAPPED",
    confirmCode: "UNMAPPED",
  });
  assert.equal(outcome.effect, "none");
  assert.equal(outcome.message, PMS_UNMAPPED_MESSAGE);
});

test("a missing PMS reservation is not a successful confirmation", () => {
  assert.equal(pmsConfirmFailure("NOT_FOUND", true), "block");
  assert.equal(pmsConfirmFailure("ROOM_UNAVAILABLE"), "retry");
  assert.equal(pmsConfirmFailure("UNCONFIGURED"), "block");
  assert.equal(pmsConfirmFailure("INVALID_ROOM"), "block");
  assert.equal(pmsConfirmFailure("HOTEL_MISMATCH"), "block");
  const outcome = approvalEffect({
    status: "new",
    syncReservationId: "res-1",
    confirmCode: "NOT_FOUND",
    confirmSkipped: true,
  });
  assert.equal(outcome.effect, "none");
  assert.equal(outcome.message, PMS_CONFIRM_MISSING_MESSAGE);
});

test("PMS confirmation failure does not commit a website booking", () => {
  const outcome = approvalEffect({
    status: "new",
    syncReservationId: "res-1",
    confirmCode: "TRANSITION_FAILED",
  });
  assert.equal(outcome.effect, "none");
  assert.equal(outcome.message, PMS_CONFIRM_RETRY_MESSAGE);
  assert.equal(
    approvalEffect({
      status: "new",
      syncReservationId: "res-1",
      confirmCode: "INVALID_STATUS",
    }).message,
    PMS_CONFIRM_RECONCILE_MESSAGE,
  );
});

test("timeout after PMS confirm retries the website commit once", () => {
  const lost = approvalEffect({
    status: "new",
    ...confirmed,
    websiteCommit: "failed",
  });
  assert.equal(lost.effect, "none");
  assert.equal(lost.message, PMS_WEBSITE_COMMIT_RETRY_MESSAGE);
  const retry = approvalEffect({ status: "new", ...confirmed, websiteCommit: "not_run" });
  assert.equal(retry.effect, "commit_website");
});

test("a lost race against approve_enquiry is recognized", () => {
  assert.equal(isEnquiryAlreadyApprovedError("enquiry already closed"), true);
  assert.equal(isEnquiryAlreadyApprovedError("dates unavailable"), false);
  assert.equal(
    approvalEffect({ status: "new", ...confirmed, websiteCommit: "already_closed" }).effect,
    "commit_website",
  );
});

test("marker write failure still blocks decline when PMS lookup is confirmed", () => {
  assert.equal(
    enquiryCloseDecision({
      verified: true,
      found: true,
      reservationId: "res-1",
      status: "confirmed",
    }),
    "block_confirmed",
  );
  assert.equal(PMS_CLOSE_UNCERTAIN_MESSAGE.includes("not declined"), true);
});

test("a timed-out confirm is recovered by a later confirmed lookup", () => {
  const recovered = approvalEffect({
    status: "new",
    syncReservationId: "res-1",
    confirmReservationId: "res-1",
    websiteCommit: "not_run",
  });
  assert.equal(recovered.effect, "commit_website");
  assert.equal(
    enquiryCloseDecision({
      verified: true,
      found: true,
      reservationId: "res-1",
      status: "confirmed",
    }),
    "block_confirmed",
  );
});

test("uncertain PMS state blocks decline and expiry", () => {
  assert.equal(enquiryCloseDecision({ verified: false, reason: "unavailable" }), "block_uncertain");
  assert.equal(
    enquiryCloseDecision({ verified: false, reason: "unconfigured" }),
    "block_uncertain",
  );
  assert.equal(
    enquiryCloseDecision({
      verified: true,
      found: true,
      reservationId: "res-1",
      status: "checked_in",
    }),
    "block_confirmed",
  );
});

test("repeated recovery of a confirmed stay does not ask for another reservation", () => {
  const first = approvalEffect({ status: "new", ...confirmed, websiteCommit: "not_run" });
  const second = approvalEffect({ status: "new", ...confirmed, websiteCommit: "already_closed" });
  assert.equal(first.effect, "commit_website");
  assert.equal(second.effect, "commit_website");
  assert.equal(second.message, undefined);
});

test("an active no-show hold is not treated as already released", () => {
  assert.equal(
    enquiryCloseDecision({
      verified: true,
      found: true,
      reservationId: "res-1",
      status: "no_show",
      inventoryClear: false,
    }),
    "release_hold",
  );
  assert.equal(
    enquiryCloseDecision({
      verified: true,
      found: true,
      reservationId: "res-1",
      status: "no_show",
    }),
    "release_hold",
  );
  assert.equal(
    enquiryCloseDecision({
      verified: true,
      found: true,
      reservationId: "res-1",
      status: "no_show",
      inventoryClear: true,
    }),
    "allow",
  );
});

test("a verified provisional hold can still be declined", () => {
  assert.equal(
    enquiryCloseDecision({
      verified: true,
      found: true,
      reservationId: "res-1",
      status: "provisional",
    }),
    "allow",
  );
  assert.equal(
    enquiryCloseDecision({
      verified: true,
      found: true,
      reservationId: "res-1",
      status: "inquiry",
    }),
    "allow",
  );
  assert.equal(enquiryCloseDecision({ verified: true, found: false }), "allow");
});

test("enquiry release is verified only after PMS is clear, and a retry does not reopen it", () => {
  assert.equal(planWebsiteDecline("declined", "decline_pending"), "release_only");
  assert.equal(
    reconcileEnquiryRelease({
      linked: true,
      transport: "ok",
      lookupStatus: "cancelled",
      inventoryClear: true,
    }).action,
    "verified",
  );
  assert.equal(
    reconcileEnquiryRelease({
      linked: true,
      transport: "rejected",
      cancelCode: "TRANSITION_FAILED",
    }).action,
    "stop",
  );
  assert.equal(
    reconcileEnquiryRelease({
      linked: true,
      transport: "timeout",
      lookupStatus: "cancelled",
      inventoryClear: true,
    }).action,
    "verified",
  );
  assert.equal(
    reconcileEnquiryRelease({
      linked: true,
      transport: "ok",
      lookupStatus: "cancelled",
      inventoryClear: true,
    }).action,
    "verified",
  );
  assert.equal(
    reconcileEnquiryRelease({ linked: true, transport: "rejected", cancelCode: "INVALID_STATUS" })
      .action,
    "stop",
  );
  assert.equal(
    reconcileEnquiryRelease({ linked: true, transport: "timeout", lookupStatus: "checked_in" })
      .action,
    "stop",
  );
  assert.equal(
    reconcileEnquiryRelease({ linked: true, transport: "timeout", lookupFailed: true }).action,
    "stop",
  );
});

test("decline still releases a provisional hold and refuses a confirmed PMS stay", () => {
  assert.equal(planWebsiteDecline("new"), "decline_then_release");
  assert.equal(planWebsiteDecline("declined"), "release_only");
  assert.equal(planWebsiteDecline("approved"), "closed");
  assert.equal(planWebsiteDecline("new", PMS_CONFIRMED_AWAITING_WEBSITE), "reconcile_confirmed");
  assert.equal(isAggregateVerified(aggregateVerifiedMarker("res-1"), "res-1"), true);
  assert.equal(isAggregateVerified(aggregateVerifiedMarker("res-1"), "res-2"), false);
  assert.equal(planWebsiteDecline("new", aggregateVerifiedMarker("res-1")), "reconcile_confirmed");
  assert.equal(PMS_DECLINE_CONFIRMED_MESSAGE.includes("not cancelled"), true);
});
