import assert from "node:assert/strict";
import { test } from "node:test";
import { resolvePmsStayQuoteAccess, settingsFromFlags } from "./pms-stay-quote-access.ts";

test("staff quotation without verified admin is rejected", () => {
  const result = resolvePmsStayQuoteAccess({
    audience: "staff",
    settings: settingsFromFlags("legacy", "legacy"),
    adminVerified: false,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "UNAUTHORIZED");
});

test("staff quotation with verified admin is allowed even while flags are legacy", () => {
  const result = resolvePmsStayQuoteAccess({
    audience: "staff",
    settings: settingsFromFlags("legacy", "legacy"),
    adminVerified: true,
  });
  assert.deepEqual(result, { ok: true, audience: "staff" });
});

test("guest quotation stays closed while pricing flags are legacy", () => {
  const result = resolvePmsStayQuoteAccess({
    audience: "guest",
    settings: settingsFromFlags("legacy", "legacy"),
    adminVerified: false,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "LEGACY");
});

test("claiming staff audience without admin does not bypass legacy guest gate", () => {
  const forged = resolvePmsStayQuoteAccess({
    audience: "staff",
    settings: settingsFromFlags("legacy", "legacy"),
    adminVerified: false,
  });
  assert.equal(forged.ok, false);
  if (!forged.ok) {
    assert.equal(forged.code, "UNAUTHORIZED");
    assert.match(forged.error, /Admin access required/i);
  }
});

test("guest quotation opens only when both pricing flags are pms", () => {
  const result = resolvePmsStayQuoteAccess({
    settings: settingsFromFlags("pms", "pms"),
    adminVerified: false,
  });
  assert.deepEqual(result, { ok: true, audience: "guest" });
});
