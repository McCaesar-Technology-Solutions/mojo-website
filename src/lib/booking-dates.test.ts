import assert from "node:assert/strict";
import test from "node:test";
import {
  PMS_DATES_BLOCKED_MESSAGE,
  PMS_DATES_INVALID_MESSAGE,
  PMS_DATES_RETRY_MESSAGE,
  PMS_DATES_UNAVAILABLE_MESSAGE,
  reconcileBookingDates,
} from "./booking-dates.ts";

const dates = { checkIn: "2026-11-02", checkOut: "2026-11-06" };

test("a verified PMS date change commits the website booking", () => {
  assert.equal(
    reconcileBookingDates({
      linked: true,
      ...dates,
      transport: "ok",
      lookupCheckIn: dates.checkIn,
      lookupCheckOut: dates.checkOut,
      lookupStatus: "confirmed",
    }).action,
    "commit_website",
  );
});

test("the same dates are idempotent after a partial website failure", () => {
  const again = reconcileBookingDates({
    linked: true,
    ...dates,
    transport: "ok",
    lookupCheckIn: dates.checkIn,
    lookupCheckOut: dates.checkOut,
  });
  assert.equal(again.action, "commit_website");
});

test("overlap and in-house rejections do not change the website booking", () => {
  const overlap = reconcileBookingDates({
    linked: true,
    ...dates,
    transport: "rejected",
    cancelCode: "ROOM_UNAVAILABLE",
  });
  assert.equal(overlap.action, "stop");
  if (overlap.action === "stop") assert.equal(overlap.message, PMS_DATES_UNAVAILABLE_MESSAGE);
  const inHouse = reconcileBookingDates({
    linked: true,
    ...dates,
    transport: "rejected",
    cancelCode: "INVALID_STATUS",
  });
  assert.equal(inHouse.action, "stop");
  if (inHouse.action === "stop") assert.equal(inHouse.message, PMS_DATES_BLOCKED_MESSAGE);
});

test("reversed dates are rejected", () => {
  const decision = reconcileBookingDates({
    linked: false,
    checkIn: "2026-11-06",
    checkOut: "2026-11-02",
    transport: "ok",
  });
  assert.equal(decision.action, "stop");
  if (decision.action === "stop") assert.equal(decision.message, PMS_DATES_INVALID_MESSAGE);
});

test("a lost response commits only when the lookup already has the requested dates", () => {
  assert.equal(
    reconcileBookingDates({
      linked: true,
      ...dates,
      transport: "timeout",
      lookupCheckIn: dates.checkIn,
      lookupCheckOut: dates.checkOut,
    }).action,
    "commit_website",
  );
  const pending = reconcileBookingDates({
    linked: true,
    ...dates,
    transport: "timeout",
    lookupCheckIn: "2026-11-01",
    lookupCheckOut: "2026-11-04",
  });
  assert.equal(pending.action, "stop");
  if (pending.action === "stop") assert.equal(pending.message, PMS_DATES_RETRY_MESSAGE);
});

test("an unlinked booking can change dates and an unverified linked booking cannot", () => {
  assert.equal(
    reconcileBookingDates({ linked: false, ...dates, transport: "unconfigured" }).action,
    "commit_website",
  );
  assert.equal(
    reconcileBookingDates({ linked: true, ...dates, transport: "unconfigured" }).action,
    "stop",
  );
  assert.equal(
    reconcileBookingDates({ linked: true, ...dates, transport: "timeout", lookupFailed: true })
      .action,
    "stop",
  );
  assert.equal(
    reconcileBookingDates({
      linked: true,
      ...dates,
      transport: "rejected",
      cancelCode: "NOT_FOUND",
    }).action,
    "commit_website",
  );
});
