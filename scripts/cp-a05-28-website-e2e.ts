/**
 * CP-A05.28 website-side isolated checks against disposable a0528_web
 * and PMS quote artifacts from the PMS E2E step.
 */
import { execFileSync } from "node:child_process";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { pmsStayQuoteCanonical, parsePmsStayQuote, mapPmsQuoteErrorForGuest } from "../src/lib/pms-stay-quote.ts";
import { pmsStayQuoteFingerprintMatches } from "../src/lib/pms-stay-quote-sign.ts";
import { resolvePmsStayQuoteAccess } from "../src/lib/pms-stay-quote-access.ts";
import { buildAcceptedQuoteForPmsSync } from "../src/lib/pms-accepted-quote-payload.ts";
import { decideAcceptedPmsQuote } from "../src/lib/enquiry-quote-identity.ts";
import { NEW_ENQUIRY_QUOTE_SOURCE, PUBLIC_LISTING_PRICE_SOURCE } from "../src/lib/website-pricing-policy.ts";

const PGBIN = "/opt/homebrew/opt/postgresql@16/bin";
const WEB_DB = "a0528_web";
const SECRET = "cp-a05-28-isolated-sync-secret";
const PROP = "08e6fe2f-70fa-4099-bd77-ece7ccf970e7";
const HOTEL = "21c2cbe7-3614-4714-b4be-b100328d9e32";
const CAT = "95c80f4c-5b6a-49a0-ada8-788b761a8d82";

const results: { ok: boolean; name: string; detail?: string }[] = [];
function pass(name: string, detail = "") {
  results.push({ ok: true, name, detail });
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
}
function fail(name: string, detail: string) {
  results.push({ ok: false, name, detail });
  console.error(`FAIL ${name} — ${detail}`);
}
function assert(name: string, cond: unknown, detail = "") {
  if (cond) pass(name, detail);
  else fail(name, detail || "assertion failed");
}

function psql(db: string, sql: string) {
  return execFileSync(
    `${PGBIN}/psql`,
    ["-h", "127.0.0.1", "-p", "55322", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-tA", "-c", sql],
    { env: { ...process.env, PGPASSWORD: "postgres" }, encoding: "utf8" },
  ).trim();
}

function main() {
  console.log("=== CP-A05.28 website isolated E2E ===");

  assert(
    "policy constants remain legacy,legacy",
    NEW_ENQUIRY_QUOTE_SOURCE === "legacy" && PUBLIC_LISTING_PRICE_SOURCE === "legacy",
  );
  assert(
    "live DB flags legacy,legacy",
    psql("postgres", "select new_enquiry_quote_source||','||public_listing_price_source from website_pricing_settings where id=1") ===
      "legacy,legacy",
  );
  assert(
    "isolated web flags pms,pms",
    psql(WEB_DB, "select new_enquiry_quote_source||','||public_listing_price_source from website_pricing_settings where id=1") ===
      "pms,pms",
  );
  assert(
    "isolated annual_rate column exists",
    psql(WEB_DB, "select exists(select 1 from information_schema.columns where table_name='listing_pms_prices' and column_name='annual_rate')") ===
      "t",
  );
  assert(
    "live annual_rate column absent",
    psql("postgres", "select exists(select 1 from information_schema.columns where table_name='listing_pms_prices' and column_name='annual_rate')") ===
      "f",
  );

  const listAnnual = psql(WEB_DB, `select annual_rate::text from listing_pms_prices where property_id='${PROP}'`);
  assert("list price annual synced", Number(listAnnual) === 96000, listAnnual);

  const artifactPath = process.env.CP_A05_28_PMS_ARTIFACT;
  if (!artifactPath) {
    fail("pms artifact path", "CP_A05_28_PMS_ARTIFACT not set");
  } else {
    const artifact = JSON.parse(readFileSync(artifactPath, "utf8")) as {
      journeyQuote: Record<string, unknown>;
      annualQuote: Record<string, unknown>;
      enquiryId: string;
      reservationId: string;
      canonical: string;
    };

    const journey = parsePmsStayQuote(artifact.journeyQuote);
    assert("website parses journey quote", Boolean(journey));
    if (journey) {
      assert("website verifies journey fingerprint", pmsStayQuoteFingerprintMatches(journey, SECRET));
      assert(
        "canonical parity with PMS",
        pmsStayQuoteCanonical({
          propertyId: journey.propertyId,
          hotelId: journey.hotelId,
          categoryId: journey.categoryId,
          checkIn: journey.checkIn,
          checkOut: journey.checkOut,
          quantity: journey.quantity,
          rateType: journey.rateType,
          nightlyRate: journey.nightlyRate,
          weeklyRate: journey.weeklyRate,
          monthlyRate: journey.monthlyRate,
          annualRate: journey.annualRate,
          accommodationSubtotal: journey.accommodationSubtotal,
          currency: "GHS",
        }) === artifact.canonical,
      );

      const forged = { ...journey, accommodationSubtotal: 1 };
      assert("forged amount rejected", !pmsStayQuoteFingerprintMatches(forged, SECRET));

      // Store accepted quote on isolated website DB
      psql(
        WEB_DB,
        `
        insert into enquiries (
          id, property_id, check_in, check_out, guests, full_name, email, phone,
          nightly_rate, cleaning_fee, service_fee, total, currency, status,
          pms_category_id, pms_reservation_id,
          accepted_nightly_rate, accepted_weekly_rate, accepted_monthly_rate, accepted_annual_rate,
          accepted_stay_total, accepted_rate_basis, quote_fingerprint, quote_expires_at,
          quote_source_updated_at, price_source
        ) values (
          '${artifact.enquiryId}', '${PROP}', '${journey.checkIn}', '${journey.checkOut}', 1,
          'CP-A05.28 Guest', 'cpa0528@example.test', '+233200000028',
          800, 0, 0, ${journey.accommodationSubtotal}, 'GHS', 'approved',
          '${CAT}', '${artifact.reservationId}',
          ${journey.nightlyRate}, ${journey.weeklyRate}, ${journey.monthlyRate}, ${journey.annualRate},
          ${journey.accommodationSubtotal}, '${journey.rateType}', '${journey.fingerprint}', '${journey.expiresAt}',
          '2026-11-14T10:00:00Z', 'pms_list'
        )
        on conflict (id) do update set
          pms_reservation_id = excluded.pms_reservation_id,
          accepted_stay_total = excluded.accepted_stay_total,
          accepted_rate_basis = excluded.accepted_rate_basis,
          status = 'approved';
      `,
      );
      const stored = psql(
        WEB_DB,
        `select accepted_stay_total::text||'|'||accepted_rate_basis||'|'||pms_reservation_id from enquiries where id='${artifact.enquiryId}'`,
      );
      const [storedTotal, storedBasis, storedRes] = stored.split("|");
      assert(
        "website enquiry snapshot matches PMS",
        Number(storedTotal) === journey.accommodationSubtotal &&
          storedBasis === journey.rateType &&
          storedRes === artifact.reservationId,
        stored,
      );

      const payload = buildAcceptedQuoteForPmsSync({
        enquiry: {
          check_in: journey.checkIn,
          check_out: journey.checkOut,
          accepted_nightly_rate: journey.nightlyRate,
          accepted_weekly_rate: journey.weeklyRate,
          accepted_monthly_rate: journey.monthlyRate,
          accepted_annual_rate: journey.annualRate,
          accepted_stay_total: journey.accommodationSubtotal,
          accepted_rate_basis: journey.rateType,
          quote_fingerprint: journey.fingerprint,
          quote_expires_at: journey.expiresAt,
          pms_category_id: CAT,
        },
        hotelId: HOTEL,
        categoryId: CAT,
      });
      assert("acceptedQuote rebuild matches subtotal", payload?.accommodationSubtotal === journey.accommodationSubtotal);

      const stale = decideAcceptedPmsQuote({
        displayed: {
          checkIn: journey.checkIn,
          checkOut: journey.checkOut,
          propertyId: PROP,
          hotelId: HOTEL,
          categoryId: CAT,
          quantity: 1,
          rateType: journey.rateType,
          nightlyRate: journey.nightlyRate,
          weeklyRate: journey.weeklyRate,
          monthlyRate: journey.monthlyRate,
          annualRate: journey.annualRate,
          total: journey.accommodationSubtotal,
          fingerprint: journey.fingerprint,
          expiresAt: journey.expiresAt,
          sourceUpdatedAt: "2026-11-14T10:00:00.000Z",
        },
        current: { ...journey, accommodationSubtotal: journey.accommodationSubtotal + 100, fingerprint: "deadbeef" },
        checkIn: journey.checkIn,
        checkOut: journey.checkOut,
        propertyId: PROP,
      });
      assert("stale mismatch rejected", !stale.ok && stale.code === "STALE", stale.code);

      const expired = decideAcceptedPmsQuote({
        displayed: {
          checkIn: journey.checkIn,
          checkOut: journey.checkOut,
          propertyId: PROP,
          hotelId: HOTEL,
          categoryId: CAT,
          quantity: 1,
          rateType: journey.rateType,
          nightlyRate: journey.nightlyRate,
          weeklyRate: journey.weeklyRate,
          monthlyRate: journey.monthlyRate,
          annualRate: journey.annualRate,
          total: journey.accommodationSubtotal,
          fingerprint: journey.fingerprint,
          expiresAt: "2020-01-01T00:00:00.000Z",
          sourceUpdatedAt: "2026-11-14T10:00:00.000Z",
        },
        current: { ...journey, expiresAt: "2020-01-01T00:00:00.000Z" },
        checkIn: journey.checkIn,
        checkOut: journey.checkOut,
        propertyId: PROP,
        now: new Date("2026-11-14T12:00:00.000Z"),
      });
      assert("expired rejected", !expired.ok && expired.code === "EXPIRED", expired.code);
    }

    const annual = parsePmsStayQuote(artifact.annualQuote);
    assert("website parses annual quote", Boolean(annual));
    if (annual) {
      assert("annual fingerprint verifies", pmsStayQuoteFingerprintMatches(annual, SECRET));
      assert("annual rate type", annual.rateType === "annual");
      assert("annual subtotal 96000", annual.accommodationSubtotal === 96000);
      assert(
        "guest annual invalid dates message",
        mapPmsQuoteErrorForGuest("INVALID_ANNUAL_DATES", "x").includes("not prorated"),
      );
    }
  }

  const staffDenied = resolvePmsStayQuoteAccess({
    audience: "staff",
    settings: { new_enquiry_quote_source: "legacy", public_listing_price_source: "legacy" },
    adminVerified: false,
  });
  assert("staff without admin rejected", !staffDenied.ok && staffDenied.code === "UNAUTHORIZED");

  const guestLegacy = resolvePmsStayQuoteAccess({
    audience: "guest",
    settings: { new_enquiry_quote_source: "legacy", public_listing_price_source: "legacy" },
    adminVerified: false,
  });
  assert("guest blocked on legacy flags", !guestLegacy.ok && guestLegacy.code === "LEGACY");

  // Wrong-secret HMAC
  const sample = {
    propertyId: PROP,
    hotelId: HOTEL,
    categoryId: CAT,
    checkIn: "2028-06-01",
    checkOut: "2028-06-04",
    quantity: 1 as const,
    rateType: "nightly" as const,
    nightlyRate: 800,
    weeklyRate: 5000,
    monthlyRate: 18000,
    annualRate: 96000,
    accommodationSubtotal: 2400,
    currency: "GHS" as const,
  };
  const fp = createHmac("sha256", SECRET).update(pmsStayQuoteCanonical(sample)).digest("hex");
  const wrong = createHmac("sha256", "wrong-secret-xxxxxxxx").update(pmsStayQuoteCanonical(sample)).digest("hex");
  assert("wrong secret differs", fp !== wrong);
  const left = Buffer.from(fp, "utf8");
  const right = Buffer.from(wrong, "utf8");
  assert("timing-safe reject wrong fp", left.length === right.length ? !timingSafeEqual(left, right) : true);

  assert(
    "live flags unchanged at end",
    psql("postgres", "select new_enquiry_quote_source||','||public_listing_price_source from website_pricing_settings where id=1") ===
      "legacy,legacy",
  );

  const failed = results.filter((r) => !r.ok);
  console.log(`\nWebsite summary ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    for (const f of failed) console.error(` - ${f.name}: ${f.detail}`);
    process.exit(1);
  }
}

main();
