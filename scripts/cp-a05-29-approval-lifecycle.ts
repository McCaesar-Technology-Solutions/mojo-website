/**
 * CP-A05.29 — Full website enquiry → PMS confirm → approve_enquiry → booking.
 * Uses disposable a0528_* databases only. Does not touch live legacy flags.
 *
 * Covers:
 * 1. Website enquiry submission (accepted signed quote stored)
 * 2. PMS enquiry ingestion
 * 3. Authorized PMS confirmation
 * 4. Website approve_enquiry RPC
 * 5. Final website booking record
 * 6. Consistent PMS reservation identity and status
 * 7. Identical accepted accommodation amounts
 * 8. Retry/idempotency and partial-failure recovery
 */
import { createHmac, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { pathToFileURL } from "node:url";

const PGBIN = "/opt/homebrew/opt/postgresql@16/bin";
const WEB_DB = "a0528_web";
const PMS_DB = "a0528_pms";
const SECRET = "cp-a05-28-isolated-sync-secret";
const JWT_SECRET = "super-secret-jwt-token-with-at-least-32-characters-long";
const ADMIN = "00000000-0000-0000-0000-0000000000aa";
const PROP = "08e6fe2f-70fa-4099-bd77-ece7ccf970e7";
const HOTEL = "21c2cbe7-3614-4714-b4be-b100328d9e32";
const CAT = "95c80f4c-5b6a-49a0-ada8-788b761a8d82";
const PMS_ROOT = "/Users/gideon/Documents/web design projects/mojo-pms-cp-a05-26";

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

function mintServiceJwt() {
  const b64url = (v: string) => Buffer.from(v).toString("base64url");
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({
      role: "service_role",
      iss: "supabase",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  );
  const data = `${header}.${payload}`;
  return `${data}.${createHmac("sha256", JWT_SECRET).update(data).digest("base64url")}`;
}

/** Unique non-overlapping Aug window so re-runs do not collide with prior booked blocks. */
function uniqueStay() {
  const day = 14 + (Date.now() % 14); // 14–27 Aug 2028
  const stayIn = `2028-08-${String(day).padStart(2, "0")}`;
  const stayOut = `2028-08-${String(day + 3).padStart(2, "0")}`;
  return { stayIn, stayOut };
}

async function ensureProxy() {
  try {
    const res = await fetch("http://127.0.0.1:18208/rest/v1/room_categories");
    if (res.ok) return;
  } catch {
    /* start */
  }
  const { spawn } = await import("node:child_process");
  const child = spawn(
    "node",
    ["/Users/gideon/Documents/web design projects/mojo hotels/scripts/cp-a05-28-rest-proxy.mjs"],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 100));
    try {
      const res = await fetch("http://127.0.0.1:18208/rest/v1/room_categories");
      if (res.ok) return;
    } catch {
      /* retry */
    }
  }
  throw new Error("rest proxy unavailable");
}

async function main() {
  console.log("=== CP-A05.29 approval lifecycle ===");
  assert(
    "live flags legacy,legacy",
    psql("postgres", "select new_enquiry_quote_source||','||public_listing_price_source from website_pricing_settings where id=1") ===
      "legacy,legacy",
  );

  await ensureProxy();
  process.env.WEBSITE_SYNC_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:18208";
  process.env.SUPABASE_SERVICE_ROLE_KEY = mintServiceJwt();
  delete process.env.RESEND_API_KEY;

  const { quoteWebsiteStay } = await import(
    pathToFileURL(`${PMS_ROOT}/lib/website/quote-stay.ts`).href
  );
  const { ingestWebsiteEnquiry, confirmWebsiteEnquiry } = await import(
    pathToFileURL(`${PMS_ROOT}/lib/website/ingest-enquiry.ts`).href
  );

  const admin = createClient("http://127.0.0.1:18208", mintServiceJwt(), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { "x-cp-a05-28-target": "pms" } },
  });

  const adminExists = psql(WEB_DB, `select exists(select 1 from public.profiles where id='${ADMIN}' and role='admin')`);
  if (adminExists !== "t") {
    psql(
      WEB_DB,
      `
      insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at)
      values ('${ADMIN}', 'authenticated', 'authenticated', 'cpa0529-admin@example.test', 'x', now())
      on conflict (id) do nothing;
      insert into public.profiles (id, full_name, role)
      values ('${ADMIN}', 'CP-A05.29 Admin', 'admin')
      on conflict (id) do update set role = 'admin';
    `,
    );
  }
  assert("admin fixture ready", psql(WEB_DB, `select role from profiles where id='${ADMIN}'`) === "admin");

  const { stayIn, stayOut } = uniqueStay();
  // Clear any leftover blocks/bookings for this window from prior partial runs.
  psql(
    WEB_DB,
    `
    delete from availability_blocks
    where property_id='${PROP}'
      and start_date < date '${stayOut}' and end_date > date '${stayIn}';
    delete from bookings
    where property_id='${PROP}'
      and check_in < date '${stayOut}' and check_out > date '${stayIn}'
      and guest_email like '%@example.test';
    delete from enquiries
    where property_id='${PROP}'
      and check_in = date '${stayIn}' and check_out = date '${stayOut}'
      and email like '%@example.test'
      and status in ('new','in_review');
  `,
  );
  psql(
    PMS_DB,
    `
    delete from reservations
    where hotel_id='${HOTEL}'
      and check_in = date '${stayIn}' and check_out = date '${stayOut}'
      and guest_name like 'Approval%';
  `,
  );

  const quoted = await quoteWebsiteStay(admin, {
    propertyId: PROP,
    checkIn: stayIn,
    checkOut: stayOut,
  });
  assert("quote for approval journey", quoted.ok, quoted.ok ? `${stayIn}→${stayOut}` : quoted.error);
  if (!quoted.ok) throw new Error("stop");

  const enquiryId = randomUUID();
  psql(
    WEB_DB,
    `
    insert into enquiries (
      id, property_id, check_in, check_out, guests, full_name, email, phone,
      nightly_rate, cleaning_fee, service_fee, total, currency, status,
      pms_category_id,
      accepted_nightly_rate, accepted_weekly_rate, accepted_monthly_rate, accepted_annual_rate,
      accepted_stay_total, accepted_rate_basis, quote_fingerprint, quote_expires_at,
      quote_source_updated_at, price_source
    ) values (
      '${enquiryId}', '${PROP}', '${stayIn}', '${stayOut}', 2,
      'Approval Guest', 'approve@example.test', '+233200000040',
      ${quoted.quote.nightlyRate}, 0, 0, ${quoted.quote.accommodationSubtotal}, 'GHS', 'new',
      '${CAT}',
      ${quoted.quote.nightlyRate}, ${quoted.quote.weeklyRate}, ${quoted.quote.monthlyRate}, ${quoted.quote.annualRate},
      ${quoted.quote.accommodationSubtotal}, '${quoted.quote.rateType}', '${quoted.quote.fingerprint}', '${quoted.quote.expiresAt}',
      '2026-11-14T10:00:00Z', 'pms_list'
    );
  `,
  );
  assert(
    "website enquiry stored accepted total",
    Number(psql(WEB_DB, `select accepted_stay_total from enquiries where id='${enquiryId}'`)) ===
      quoted.quote.accommodationSubtotal,
  );

  const ingested = await ingestWebsiteEnquiry(admin, {
    enquiryId,
    propertyId: PROP,
    checkIn: stayIn,
    checkOut: stayOut,
    guests: 2,
    fullName: "Approval Guest",
    email: "approve@example.test",
    phone: "+233200000040",
    acceptedQuote: {
      hotelId: HOTEL,
      categoryId: CAT,
      checkIn: stayIn,
      checkOut: stayOut,
      quantity: 1,
      rateType: quoted.quote.rateType,
      nightlyRate: quoted.quote.nightlyRate,
      weeklyRate: quoted.quote.weeklyRate,
      monthlyRate: quoted.quote.monthlyRate,
      annualRate: quoted.quote.annualRate,
      accommodationSubtotal: quoted.quote.accommodationSubtotal,
      fingerprint: quoted.quote.fingerprint,
      expiresAt: quoted.quote.expiresAt,
    },
  });
  assert("PMS ingest", ingested.ok, ingested.ok ? ingested.reservationId : `${ingested.code}`);
  if (!ingested.ok) throw new Error("stop");

  // Idempotent re-ingest before confirm.
  const reinjest = await ingestWebsiteEnquiry(admin, {
    enquiryId,
    propertyId: PROP,
    checkIn: stayIn,
    checkOut: stayOut,
    guests: 2,
    fullName: "Approval Guest",
    email: "approve@example.test",
    phone: "+233200000040",
    acceptedQuote: {
      hotelId: HOTEL,
      categoryId: CAT,
      checkIn: stayIn,
      checkOut: stayOut,
      quantity: 1,
      rateType: quoted.quote.rateType,
      nightlyRate: quoted.quote.nightlyRate,
      weeklyRate: quoted.quote.weeklyRate,
      monthlyRate: quoted.quote.monthlyRate,
      annualRate: quoted.quote.annualRate,
      accommodationSubtotal: quoted.quote.accommodationSubtotal,
      fingerprint: quoted.quote.fingerprint,
      expiresAt: quoted.quote.expiresAt,
    },
  });
  assert(
    "ingest retry reuses reservation",
    reinjest.ok && reinjest.reservationId === ingested.reservationId && reinjest.reused === true,
    reinjest.ok ? `${reinjest.reservationId}|reused=${reinjest.reused}` : `${reinjest.code}`,
  );

  psql(
    WEB_DB,
    `update enquiries set pms_reservation_id='${ingested.reservationId}', status='in_review' where id='${enquiryId}'`,
  );

  const confirmed = await confirmWebsiteEnquiry(admin, enquiryId);
  assert("PMS confirm", confirmed.ok, confirmed.ok ? String(confirmed.status) : `${confirmed.code}:${confirmed.error}`);

  const pmsRow = psql(
    PMS_DB,
    `select id||'|'||status||'|'||total_amount::text||'|'||coalesce(website_enquiry_id::text,'')
     from reservations where id='${ingested.reservationId}'`,
  );
  const [pmsId, pmsStatus, pmsTotal, pmsEnquiry] = pmsRow.split("|");
  assert("PMS reservation identity stable", pmsId === ingested.reservationId, pmsRow);
  assert("PMS reservation confirmed", pmsStatus === "confirmed", pmsRow);
  assert(
    "PMS accommodation amount matches accepted quote",
    Number(pmsTotal) === quoted.quote.accommodationSubtotal,
    pmsRow,
  );
  assert("PMS reservation linked to website enquiry", pmsEnquiry === enquiryId, pmsRow);

  // Confirm retry is idempotent / safe.
  const reconfirm = await confirmWebsiteEnquiry(admin, enquiryId);
  assert(
    "confirm retry remains confirmed",
    reconfirm.ok && String(reconfirm.status) === "confirmed",
    reconfirm.ok ? String(reconfirm.status) : `${reconfirm.code}`,
  );

  // Unauthorized approve (no admin claim)
  let unauthorized = false;
  try {
    psql(WEB_DB, `select public.approve_enquiry('${enquiryId}', 'nope')`);
  } catch (e) {
    unauthorized = /not authorized/i.test(String(e));
  }
  assert("approve_enquiry rejects non-admin", unauthorized);

  // Partial-failure recovery: foreign booked block blocks approve; clear and retry.
  psql(
    WEB_DB,
    `
    insert into availability_blocks (property_id, start_date, end_date, reason)
    values ('${PROP}', '${stayIn}', '${stayOut}', 'manual');
  `,
  );
  let blocked = false;
  try {
    psql(
      WEB_DB,
      `
      select set_config('request.jwt.claim.sub', '${ADMIN}', true);
      select public.approve_enquiry('${enquiryId}', 'should fail');
    `,
    );
  } catch (e) {
    blocked = /dates unavailable/i.test(String(e));
  }
  assert("approve blocked while dates unavailable", blocked);
  assert(
    "enquiry still in_review after blocked approve",
    psql(WEB_DB, `select status from enquiries where id='${enquiryId}'`) === "in_review",
  );
  assert(
    "no booking created after blocked approve",
    psql(WEB_DB, `select count(*) from bookings where enquiry_id='${enquiryId}'`) === "0",
  );

  psql(
    WEB_DB,
    `
    delete from availability_blocks
    where property_id='${PROP}'
      and reason='manual'
      and start_date='${stayIn}' and end_date='${stayOut}';
  `,
  );

  const bookingId = psql(
    WEB_DB,
    `
    select set_config('request.jwt.claim.sub', '${ADMIN}', true);
    select public.approve_enquiry('${enquiryId}', 'CP-A05.29 isolated approve');
  `,
  )
    .split("\n")
    .pop()!;
  assert("approve_enquiry returned booking id", /^[0-9a-f-]{36}$/i.test(bookingId), bookingId);

  const booking = psql(
    WEB_DB,
    `select status||'|'||total::text||'|'||enquiry_id||'|'||coalesce(pms_category_id::text,'') from bookings where id='${bookingId}'`,
  );
  const [bStatus, bTotal, bEnquiry, bCat] = booking.split("|");
  assert("booking confirmed", bStatus === "confirmed", booking);
  assert("booking total matches accepted quote", Number(bTotal) === quoted.quote.accommodationSubtotal, booking);
  assert("booking linked to enquiry", bEnquiry === enquiryId, booking);
  assert("booking category matches", bCat === CAT, booking);

  const enquiryStatus = psql(WEB_DB, `select status from enquiries where id='${enquiryId}'`);
  assert("enquiry approved", enquiryStatus === "approved", enquiryStatus);

  const linkedPms = psql(
    WEB_DB,
    `select coalesce(pms_reservation_id::text,'') from enquiries where id='${enquiryId}'`,
  );
  assert("website keeps PMS reservation identity", linkedPms === ingested.reservationId, linkedPms);

  // Idempotent / already-closed retry
  let closedRetry = false;
  try {
    psql(
      WEB_DB,
      `
      select set_config('request.jwt.claim.sub', '${ADMIN}', true);
      select public.approve_enquiry('${enquiryId}', 'retry');
    `,
    );
  } catch (e) {
    closedRetry = /already closed/i.test(String(e));
  }
  assert("second approve_enquiry fails closed", closedRetry);

  const bookingCount = psql(WEB_DB, `select count(*) from bookings where enquiry_id='${enquiryId}'`);
  assert("no duplicate bookings", bookingCount === "1", bookingCount);

  assert(
    "live flags still legacy,legacy",
    psql("postgres", "select new_enquiry_quote_source||','||public_listing_price_source from website_pricing_settings where id=1") ===
      "legacy,legacy",
  );

  const failed = results.filter((r) => !r.ok);
  console.log(`\nApproval lifecycle ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    for (const f of failed) console.error(` - ${f.name}: ${f.detail}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
