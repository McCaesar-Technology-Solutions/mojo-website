import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { parsePmsStayQuote, pmsStayQuoteCanonical } from "./pms-stay-quote.ts";
import { pmsStayQuoteFingerprintMatches } from "./pms-stay-quote-sign.ts";

test("PMS quote HTTP payload is rejected when inventoryHeld is true", () => {
  const parsed = parsePmsStayQuote({
    currency: "GHS",
    propertyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    hotelId: "11111111-1111-4111-8111-111111111111",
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
    inventoryHeld: true,
    issuedAt: "2026-11-14T12:00:00.000Z",
    expiresAt: "2026-11-14T12:15:00.000Z",
    fingerprint: "x",
  });
  assert.equal(parsed, null);
});

test("quantity greater than one is not a guest quote", () => {
  const parsed = parsePmsStayQuote({
    currency: "GHS",
    propertyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    hotelId: "11111111-1111-4111-8111-111111111111",
    categoryId: "33333333-3333-4333-8333-333333333333",
    checkIn: "2028-06-01",
    checkOut: "2028-06-04",
    quantity: 2,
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
    fingerprint: "x",
  });
  assert.equal(parsed, null);
});

test("wrong tenant secret does not verify another environment's quote", () => {
  const input = {
    propertyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    hotelId: "11111111-1111-4111-8111-111111111111",
    categoryId: "33333333-3333-4333-8333-333333333333",
    checkIn: "2028-06-01",
    checkOut: "2028-06-04",
    quantity: 1,
    rateType: "nightly" as const,
    nightlyRate: 800,
    weeklyRate: 5000,
    monthlyRate: 18000,
    annualRate: 0,
    accommodationSubtotal: 2400,
    currency: "GHS" as const,
  };
  const fingerprint = createHmac("sha256", "production-secret-at-least-16")
    .update(pmsStayQuoteCanonical(input))
    .digest("hex");
  const quote = parsePmsStayQuote({
    ...input,
    nights: 3,
    rateBasisLabel: "Nightly",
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
  assert.equal(pmsStayQuoteFingerprintMatches(quote!, "demo-secret-at-least-16xx"), false);
});
