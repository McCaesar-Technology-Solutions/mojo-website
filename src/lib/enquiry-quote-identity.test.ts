import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCustomerStayQuote,
  decideAcceptedPmsQuote,
  QUOTE_STALE_MESSAGE,
} from "./enquiry-quote-identity.ts";
import type { PmsStayQuote } from "./pms-stay-quote.ts";

const stay = (overrides: Partial<PmsStayQuote> = {}): PmsStayQuote => ({
  currency: "GHS",
  propertyId: "11111111-1111-4111-8111-111111111111",
  hotelId: "22222222-2222-4222-8222-222222222222",
  categoryId: "33333333-3333-4333-8333-333333333333",
  checkIn: "2028-06-01",
  checkOut: "2028-06-04",
  quantity: 1,
  nights: 3,
  rateType: "nightly",
  rateBasisLabel: "Nightly",
  nightlyRate: 800,
  weeklyRate: 5000,
  monthlyRate: 18000,
  annualRate: 0,
  accommodationSubtotal: 2400,
  cleaningFee: 0,
  websiteServiceFee: 0,
  payableTotalKnown: false,
  taxesUnresolved: true,
  taxDisclosure: "tax",
  inventoryHeld: false,
  issuedAt: "2026-11-14T12:00:00.000Z",
  expiresAt: "2026-11-14T12:15:00.000Z",
  fingerprint: "abc",
  ...overrides,
});

test("PMS customer quotes omit cleaning and service fees", () => {
  const quote = buildCustomerStayQuote(
    {
      kind: "pms",
      nightly: 800,
      weekly: null,
      monthly: null,
      annual: null,
      cleaning: 0,
      serviceRate: 0,
      original: null,
      currency: "GHS",
      sourceUpdatedAt: "2026-11-14T10:00:00.000Z",
      taxDisclosure: "tax",
    },
    "2028-06-01",
    "2028-06-04",
    stay(),
  );
  assert.equal(quote.status, "ready");
  if (quote.status !== "ready") return;
  assert.equal(quote.source, "pms_stay");
  assert.equal(quote.cleaning, 0);
  assert.equal(quote.serviceFee, 0);
  assert.equal(quote.storedTotal, 2400);
  assert.equal(quote.payableTotalKnown, false);
});

test("same-day checkout is invalid", () => {
  const quote = buildCustomerStayQuote(
    {
      kind: "pms",
      nightly: 800,
      weekly: null,
      monthly: null,
      annual: null,
      cleaning: 0,
      serviceRate: 0,
      original: null,
      currency: "GHS",
      sourceUpdatedAt: "2026-11-14T10:00:00.000Z",
      taxDisclosure: "tax",
    },
    "2028-06-01",
    "2028-06-01",
    stay({ checkOut: "2028-06-01" }),
  );
  assert.equal(quote.status, "invalid_dates");
});

test("a weekly-only PMS rate change between display and submit is stale", () => {
  const displayed = {
    checkIn: "2028-06-01",
    checkOut: "2028-06-08",
    propertyId: "11111111-1111-4111-8111-111111111111",
    hotelId: "22222222-2222-4222-8222-222222222222",
    categoryId: "33333333-3333-4333-8333-333333333333",
    quantity: 1 as const,
    rateType: "weekly" as const,
    nightlyRate: 800,
    weeklyRate: 5000,
    monthlyRate: 18000,
    annualRate: 0,
    total: 5000,
    fingerprint: "weekly-a",
    expiresAt: "2026-11-14T12:15:00.000Z",
    sourceUpdatedAt: "2026-11-14T10:00:00.000Z",
  };
  const stale = decideAcceptedPmsQuote({
    displayed,
    current: stay({
      checkOut: "2028-06-08",
      nights: 7,
      rateType: "weekly",
      weeklyRate: 5600,
      accommodationSubtotal: 5600,
      fingerprint: "weekly-b",
    }),
    checkIn: "2028-06-01",
    checkOut: "2028-06-08",
    propertyId: displayed.propertyId,
    now: new Date("2026-11-14T12:00:00.000Z"),
  });
  assert.equal(stale.ok, false);
  if (stale.ok) return;
  assert.equal(stale.code, "STALE");
  assert.equal(stale.error, QUOTE_STALE_MESSAGE);

  const fresh = decideAcceptedPmsQuote({
    displayed,
    current: stay({
      checkOut: "2028-06-08",
      nights: 7,
      rateType: "weekly",
      accommodationSubtotal: 5000,
      fingerprint: "weekly-a",
    }),
    checkIn: "2028-06-01",
    checkOut: "2028-06-08",
    propertyId: displayed.propertyId,
    now: new Date("2026-11-14T12:00:00.000Z"),
  });
  assert.equal(fresh.ok, true);
});

test("PMS display without a stay quote does not invent nightly times nights", () => {
  const quote = buildCustomerStayQuote(
    {
      kind: "pms",
      nightly: 800,
      weekly: null,
      monthly: null,
      annual: null,
      cleaning: 0,
      serviceRate: 0,
      original: null,
      currency: "GHS",
      sourceUpdatedAt: "2026-11-14T10:00:00.000Z",
      taxDisclosure: "tax",
    },
    "2028-06-01",
    "2028-06-08",
    null,
  );
  assert.equal(quote.status, "pending");
});
