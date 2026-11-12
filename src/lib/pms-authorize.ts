import { timingSafeEqual } from "node:crypto";

/** Shared secret for PMS → website occupancy and listing-map pushes. */
export function authorizePms(request: Request): boolean {
  const secret = process.env.PMS_SYNC_SECRET?.trim() ?? "";
  if (secret.length < 16) return false;
  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (auth.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(auth), Buffer.from(expected));
  } catch {
    return false;
  }
}

export function expectedPmsTenant(): "production" | "demo" {
  const value = process.env.PMS_SYNC_TENANT?.trim().toLowerCase();
  return value === "demo" ? "demo" : "production";
}
