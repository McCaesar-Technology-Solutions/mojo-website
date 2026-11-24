import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import {
  parsePmsStayQuote,
  pmsStayQuoteCanonical,
  pmsStayQuoteIsExpired,
  pmsStayQuotesAlign,
  acceptedFromPmsStayQuote,
} from "./pms-stay-quote.ts";
import { pmsStayQuoteFingerprintMatches } from "./pms-stay-quote-sign.ts";

const secret = "cp-a05-19-quote-secret-at-least-16";
const canonicalInput = {
  propertyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  hotelId: "11111111-1111-4111-8111-111111111111",
  categoryId: "33333333-3333-4333-8333-333333333333",
  checkIn: "2028-06-01",
  checkOut: "2028-06-08",
  quantity: 1,
  rateType: "weekly" as const,
  nightlyRate: 800,
  weeklyRate: 5000,
  monthlyRate: 18000,
  annualRate: 0,
  accommodationSubtotal: 5000,
  currency: "GHS" as const,
};

test("website verifies the PMS fingerprint without calculating the stay total", () => {
  const fingerprint = createHmac("sha256", secret)
    .update(pmsStayQuoteCanonical(canonicalInput))
    .digest("hex");
  const quote = parsePmsStayQuote({
    ...canonicalInput,
    nights: 7,
    rateBasisLabel: "Weekly (prorated)",
    cleaningFee: 0,
    websiteServiceFee: 0,
    payableTotalKnown: false,
    taxesUnresolved: true,
    taxDisclosure: "tax",
    inventoryHeld: false,
    issuedAt: "2026-11-14T12:00:00.000Z",
    expiresAt: "2026-11-14T12:15:00.000Z",
    fingerprint,
  });
  assert.ok(quote);
  assert.equal(pmsStayQuoteFingerprintMatches(quote!, secret), true);
  assert.equal(quote!.accommodationSubtotal, 5000);
});

test("tampered amounts fail the fingerprint", () => {
  const fingerprint = createHmac("sha256", secret)
    .update(pmsStayQuoteCanonical(canonicalInput))
    .digest("hex");
  const quote = parsePmsStayQuote({
    ...canonicalInput,
    accommodationSubtotal: 1,
    nights: 7,
    rateBasisLabel: "Weekly (prorated)",
    cleaningFee: 0,
    websiteServiceFee: 0,
    payableTotalKnown: false,
    taxesUnresolved: true,
    taxDisclosure: "tax",
    inventoryHeld: false,
    issuedAt: "2026-11-14T12:00:00.000Z",
    expiresAt: "2026-11-14T12:15:00.000Z",
    fingerprint,
  });
  assert.ok(quote);
  assert.equal(pmsStayQuoteFingerprintMatches(quote!, secret), false);
});

test("expired quotes are rejected", () => {
  assert.equal(
    pmsStayQuoteIsExpired(
      { expiresAt: "2026-11-14T12:00:00.000Z" },
      new Date("2026-11-14T12:00:01.000Z"),
    ),
    true,
  );
});

test("annual quotes bind annualRate into the PMS fingerprint contract", () => {
  const annualInput = {
    ...canonicalInput,
    checkOut: "2029-06-01",
    rateType: "annual" as const,
    annualRate: 96000,
    accommodationSubtotal: 96000,
  };
  const fingerprint = createHmac("sha256", secret)
    .update(pmsStayQuoteCanonical(annualInput))
    .digest("hex");
  const quote = parsePmsStayQuote({
    ...annualInput,
    nights: 365,
    rateBasisLabel: "Annual",
    cleaningFee: 0,
    websiteServiceFee: 0,
    payableTotalKnown: false,
    taxesUnresolved: true,
    taxDisclosure: "tax",
    inventoryHeld: false,
    issuedAt: "2026-11-14T12:00:00.000Z",
    expiresAt: "2026-11-14T12:15:00.000Z",
    fingerprint,
  });
  assert.ok(quote);
  assert.equal(quote!.rateType, "annual");
  assert.equal(quote!.annualRate, 96000);
  assert.equal(quote!.accommodationSubtotal, 96000);
  assert.equal(pmsStayQuoteFingerprintMatches(quote!, secret), true);
  assert.notEqual(
    pmsStayQuoteCanonical(annualInput),
    pmsStayQuoteCanonical({ ...annualInput, annualRate: 99000 }),
  );
});

test("displayed and current quotes must match identity including weekly rate", () => {
  const fingerprint = "same";
  const current = parsePmsStayQuote({
    ...canonicalInput,
    nights: 7,
    rateBasisLabel: "Weekly (prorated)",
    cleaningFee: 0,
    websiteServiceFee: 0,
    payableTotalKnown: false,
    taxesUnresolved: true,
    taxDisclosure: "tax",
    inventoryHeld: false,
    issuedAt: "2026-11-14T12:00:00.000Z",
    expiresAt: "2026-11-14T12:15:00.000Z",
    fingerprint,
  });
  assert.ok(current);
  const displayed = acceptedFromPmsStayQuote(current!, "2026-11-14T10:00:00.000Z");
  assert.equal(pmsStayQuotesAlign(displayed, current!), true);
  assert.equal(
    pmsStayQuotesAlign({ ...displayed, weeklyRate: 5600, fingerprint: "other" }, current!),
    false,
  );
});
