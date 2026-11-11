import assert from "node:assert/strict";
import test from "node:test";
import {
  PMS_CANCEL_BLOCKED_MESSAGE,
  PMS_CANCEL_RETRY_MESSAGE,
  PMS_CANCEL_UNAVAILABLE_MESSAGE,
  reconcileBookingCancel,
} from "./booking-cancel.ts";

test("a booking with no PMS reservation can be cancelled on the website", () => {
  assert.equal(
    reconcileBookingCancel({ linked: false, transport: "unconfigured" }).action,
    "commit_website",
  );
});

test("a successful PMS cancel commits the website booking", () => {
  assert.equal(
    reconcileBookingCancel({ linked: true, transport: "ok", lookupStatus: "cancelled" }).action,
    "commit_website",
  );
});

test("an already cancelled reservation is idempotent", () => {
  assert.equal(
    reconcileBookingCancel({ linked: true, transport: "ok", lookupStatus: "cancelled" }).action,
    "commit_website",
  );
  assert.equal(
    reconcileBookingCancel({ linked: true, transport: "rejected", cancelCode: "NOT_FOUND" }).action,
    "commit_website",
  );
});

test("a lost response commits only when the status lookup shows the stay is clear", () => {
  assert.equal(
    reconcileBookingCancel({
      linked: true,
      transport: "timeout",
      lookupStatus: "cancelled",
    }).action,
    "commit_website",
  );
  const still = reconcileBookingCancel({
    linked: true,
    transport: "timeout",
    lookupStatus: "confirmed",
  });
  assert.equal(still.action, "stop");
  if (still.action === "stop") assert.equal(still.message, PMS_CANCEL_RETRY_MESSAGE);
});

test("an unavailable PMS does not cancel a linked booking", () => {
  const decision = reconcileBookingCancel({ linked: true, transport: "unconfigured" });
  assert.equal(decision.action, "stop");
  if (decision.action === "stop") assert.equal(decision.message, PMS_CANCEL_UNAVAILABLE_MESSAGE);
  const lost = reconcileBookingCancel({ linked: true, transport: "timeout", lookupFailed: true });
  assert.equal(lost.action, "stop");
});

test("a verified missing reservation is the only missing-reservation success", () => {
  assert.equal(
    reconcileBookingCancel({ linked: true, transport: "rejected", cancelCode: "NOT_FOUND" }).action,
    "commit_website",
  );
});

test("lookup failures and unknown statuses fail closed when a reservation id is stored", () => {
  for (const input of [
    { linked: true, transport: "unconfigured" as const },
    { linked: true, transport: "timeout" as const, lookupFailed: true },
    { linked: true, transport: "timeout" as const, lookupStatus: null },
    { linked: true, transport: "ok" as const, lookupStatus: "mystery" },
    { linked: true, transport: "rejected" as const, cancelCode: "RPC_ERROR" },
  ]) {
    assert.equal(reconcileBookingCancel(input).action, "stop");
  }
});

test("released stays and a verified no-show release can be retried after a lost response", () => {
  assert.equal(
    reconcileBookingCancel({ linked: true, transport: "timeout", lookupStatus: "released" }).action,
    "commit_website",
  );
  assert.equal(
    reconcileBookingCancel({
      linked: true,
      transport: "timeout",
      lookupStatus: "no_show",
      inventoryClear: true,
    }).action,
    "commit_website",
  );
  const held = reconcileBookingCancel({
    linked: true,
    transport: "timeout",
    lookupStatus: "no_show",
    inventoryClear: false,
  });
  assert.equal(held.action, "stop");
  const unknown = reconcileBookingCancel({
    linked: true,
    transport: "timeout",
    lookupStatus: "no_show",
  });
  assert.equal(unknown.action, "stop");
});

test("a failed release or status lookup leaves the website booking unchanged", () => {
  assert.equal(
    reconcileBookingCancel({
      linked: true,
      transport: "rejected",
      cancelCode: "HOLD_NOT_VERIFIED",
    }).action,
    "stop",
  );
  assert.equal(
    reconcileBookingCancel({
      linked: true,
      transport: "rejected",
      cancelCode: "HOLD_RELEASE_FAILED",
    }).action,
    "stop",
  );
});

test("checked-in and other blocking statuses are not cancelled from the website", () => {
  const decision = reconcileBookingCancel({
    linked: true,
    transport: "rejected",
    cancelCode: "INVALID_STATUS",
  });
  assert.equal(decision.action, "stop");
  if (decision.action === "stop") assert.equal(decision.message, PMS_CANCEL_BLOCKED_MESSAGE);
});
