import assert from "node:assert/strict";
import test from "node:test";
import { isTransientReadFailure } from "./transient-read.ts";

test("AbortError and network failures are transient", () => {
  assert.equal(isTransientReadFailure(Object.assign(new Error("aborted"), { name: "AbortError" })), true);
  assert.equal(isTransientReadFailure(new Error("fetch failed")), true);
  assert.equal(isTransientReadFailure(new Error("ECONNRESET")), true);
});

test("ordinary query failures are not transient", () => {
  assert.equal(isTransientReadFailure(new Error("permission denied")), false);
  assert.equal(isTransientReadFailure(null), false);
});
