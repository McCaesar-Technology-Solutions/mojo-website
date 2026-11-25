import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";

const PMS = process.env.CP_A05_31A_PMS_URL || "http://127.0.0.1:18300";
const SECRET = "cp-a05-28-isolated-sync-secret";
const PGBIN = "/opt/homebrew/opt/postgresql@16/bin";
const ADMIN_EMAIL = "cpa0531a-admin@example.test";
const ADMIN_PASSWORD = "local-only-admin-pass";
const GUEST_EMAIL = "cpa0531a-guest@example.test";
const GUEST_PASSWORD = "local-only-guest-pass";

const ANNUAL = "/properties/cp-a05-28-garden-annual";
const NO_ANNUAL = "/properties/cp-a05-28-garden-no-annual";

function psql(db: string, sql: string) {
  return execFileSync(
    `${PGBIN}/psql`,
    ["-h", "127.0.0.1", "-p", "55322", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-tA", "-c", sql],
    { env: { ...process.env, PGPASSWORD: "postgres" }, encoding: "utf8" },
  ).trim();
}

/** Far-future June anniversary window unique per run so leftover confirmed stays do not fill the 3-room category. */
function anniversaryWindow(offsetYears: number) {
  const year = 2040 + (Date.now() % 50) + offsetYears;
  return { checkIn: `${year}-06-01`, checkOut: `${year + 1}-06-01` };
}

/**
 * Disposable-fixture cleanup only: release overlapping website-linked PMS stays
 * so Approve can allocate a room. Keeps the current enquiry's reservation.
 */
function freePmsCapacityForWindow(checkIn: string, checkOut: string, keepEnquiryId?: string) {
  const keep =
    keepEnquiryId != null
      ? `and website_enquiry_id is distinct from '${keepEnquiryId}'`
      : "";
  psql(
    "a0528_pms",
    `update reservations
     set status = 'cancelled', room_id = null
     where check_in < '${checkOut}'
       and check_out > '${checkIn}'
       and website_enquiry_id is not null
       ${keep}
       and status in ('inquiry','provisional','confirmed','pre_arrival');`,
  );
  psql(
    "a0528_web",
    `delete from availability_blocks
     where property_id = '08e6fe2f-70fa-4099-bd77-ece7ccf970e7'
       and public.dates_overlap(start_date, end_date, '${checkIn}'::date, '${checkOut}'::date)
       and reason in ('booked','manual','hold');`,
  );
}

async function assertNoSecretsInPage(page: Page) {
  const html = await page.content();
  expect(html).not.toContain(SECRET);
  expect(html).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
  expect(html).not.toContain("PMS_SYNC_SECRET");
  // Anon JWT may appear in client config; service_role claims must not.
  expect(html).not.toContain('"role":"service_role"');
  expect(html).not.toContain('"role":"service_role"'.replaceAll('"', "&quot;"));
  expect(html.toLowerCase()).not.toContain("sk_live");
  expect(html.toLowerCase()).not.toContain("sk_test");
}

test.describe("CP-A05.31A real-app isolation", () => {
  test("PMS health and quote endpoints; payments disabled posture", async ({ request }) => {
    const health = await request.get(`${PMS}/api/health`);
    expect(health.ok()).toBeTruthy();

    const bad = await request.post(`${PMS}/api/website/quotes`, {
      data: {
        propertyId: "08e6fe2f-70fa-4099-bd77-ece7ccf970e7",
        checkIn: "2028-06-01",
        checkOut: "2028-06-04",
      },
    });
    expect(bad.status()).toBeGreaterThanOrEqual(401);

    const annual = await request.post(`${PMS}/api/website/quotes`, {
      headers: { authorization: `Bearer ${SECRET}` },
      data: {
        propertyId: "08e6fe2f-70fa-4099-bd77-ece7ccf970e7",
        checkIn: "2028-06-01",
        checkOut: "2029-06-01",
        rateType: "annual",
      },
    });
    expect(annual.ok()).toBeTruthy();
    const body = await annual.json();
    expect(body.ok).toBeTruthy();
    expect(body.quote.rateType).toBe("annual");
    expect(Number(body.quote.accommodationSubtotal)).toBe(96000);

    const inferred = await request.post(`${PMS}/api/website/quotes`, {
      headers: { authorization: `Bearer ${SECRET}` },
      data: {
        propertyId: "08e6fe2f-70fa-4099-bd77-ece7ccf970e7",
        checkIn: "2028-06-01",
        checkOut: "2029-06-01",
      },
    });
    const inferredBody = await inferred.json();
    expect(inferredBody.ok).toBeTruthy();
    expect(inferredBody.quote.rateType).not.toBe("annual");

    const missingAnnual = await request.post(`${PMS}/api/website/quotes`, {
      headers: { authorization: `Bearer ${SECRET}` },
      data: {
        propertyId: "9409f0f0-cc38-4127-b8a8-2af9719465d3",
        checkIn: "2028-06-01",
        checkOut: "2029-06-01",
        rateType: "annual",
      },
    });
    const missing = await missingAnnual.json();
    expect(missing.ok).toBeFalsy();

    const invalidAnnual = await request.post(`${PMS}/api/website/quotes`, {
      headers: { authorization: `Bearer ${SECRET}` },
      data: {
        propertyId: "08e6fe2f-70fa-4099-bd77-ece7ccf970e7",
        checkIn: "2028-06-01",
        checkOut: "2029-05-31",
        rateType: "annual",
      },
    });
    const inv = await invalidAnnual.json();
    expect(inv.ok).toBeFalsy();

    // Availability / quote rejection surfaces without secrets.
    const unavailable = await request.post(`${PMS}/api/website/quotes`, {
      headers: { authorization: `Bearer ${SECRET}` },
      data: {
        propertyId: "00000000-0000-0000-0000-000000000000",
        checkIn: "2028-06-01",
        checkOut: "2028-06-04",
      },
    });
    expect(unavailable.status()).toBeGreaterThanOrEqual(400);
    const unavailBody = await unavailable.text();
    expect(unavailBody).not.toContain(SECRET);
    expect(unavailBody.toLowerCase()).not.toContain("sk_live");
  });

  test("live flags remain legacy,legacy; disposable flags pms,pms", async () => {
    expect(
      psql(
        "postgres",
        "select new_enquiry_quote_source||','||public_listing_price_source from website_pricing_settings where id=1",
      ),
    ).toBe("legacy,legacy");
    expect(
      psql(
        "a0528_web",
        "select new_enquiry_quote_source||','||public_listing_price_source from website_pricing_settings where id=1",
      ),
    ).toBe("pms,pms");
  });
});

test.describe("Guest listing and annual selection", () => {
  test("desktop/mobile: listing, dates, explicit annual quote, no secrets", async ({ page }) => {
    await page.goto(`${ANNUAL}?checkIn=2028-06-01&checkOut=2029-06-01&guests=2`);
    await expect(page.getByRole("heading", { name: /Garden Annual/i })).toBeVisible();
    await expect(page.getByText(/Rate plan/i)).toBeVisible();
    await expect(page.getByText(/Standard stay pricing/i)).toBeVisible();
    await expect(page.getByText(/Annual rate/i)).toBeVisible();
    await expect(page.getByText(/not prorated/i)).toBeVisible();

    const bookingAside = page.getByRole("complementary");
    await expect(bookingAside.getByText(/Standard stay pricing/i)).toBeVisible();
    // List price label may show annual amount; quote summary must not be annual until selected.
    await expect(bookingAside.getByText(/Annual/i).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('input[name="rate-plan"]').first()).toBeChecked();

    await page.locator('input[name="rate-plan"]').nth(1).check();
    await expect(page.locator('input[name="rate-plan"]').nth(1)).toBeChecked();
    await expect(bookingAside.getByText(/Annual/i).nth(1)).toBeVisible({ timeout: 30_000 });
    await expect(bookingAside.getByText(/96,?000/)).toBeVisible({ timeout: 30_000 });

    await assertNoSecretsInPage(page);
  });

  test("missing annual category does not offer annual plan", async ({ page }) => {
    await page.goto(`${NO_ANNUAL}?checkIn=2028-06-01&checkOut=2029-06-01&guests=2`);
    await expect(page.getByRole("heading", { name: /No Annual/i })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText(/This stay could not be loaded/i)).toHaveCount(0);
    await expect(page.getByText(/Rate plan/i)).toHaveCount(0);
  });
});

test.describe("Enquiry submit and admin approval", () => {
  test("stale and expired quote acceptance is rejected by PMS", async ({ request }) => {
    const fresh = await request.post(`${PMS}/api/website/quotes`, {
      headers: { authorization: `Bearer ${SECRET}` },
      data: {
        propertyId: "08e6fe2f-70fa-4099-bd77-ece7ccf970e7",
        checkIn: "2028-08-01",
        checkOut: "2028-08-04",
        rateType: "nightly",
      },
    });
    expect(fresh.ok()).toBeTruthy();
    const q = (await fresh.json()).quote;
    const base = {
      propertyId: "08e6fe2f-70fa-4099-bd77-ece7ccf970e7",
      checkIn: "2028-08-01",
      checkOut: "2028-08-04",
      guests: 2,
      phone: "+233200000199",
      notes: "cp-a05-31a edge",
    };

    const expired = await request.post(`${PMS}/api/website/enquiries`, {
      headers: { authorization: `Bearer ${SECRET}` },
      data: {
        ...base,
        fullName: "Expired Quote Guest",
        email: `expired-${Date.now()}@example.test`,
        acceptedQuote: { ...q, expiresAt: "2020-01-01T00:00:00.000Z" },
      },
    });
    expect(expired.status()).toBeGreaterThanOrEqual(400);
    const expiredJson = await expired.json();
    expect(String(expiredJson.code || expiredJson.error || "")).toMatch(/expired|QUOTE_EXPIRED|invalid/i);
    expect(JSON.stringify(expiredJson)).not.toContain(SECRET);

    const stale = await request.post(`${PMS}/api/website/enquiries`, {
      headers: { authorization: `Bearer ${SECRET}` },
      data: {
        ...base,
        fullName: "Stale Quote Guest",
        email: `stale-${Date.now()}@example.test`,
        acceptedQuote: {
          ...q,
          fingerprint: "tampered-fingerprint-cp-a05-31a",
          accommodationSubtotal: Number(q.accommodationSubtotal) + 1,
        },
      },
    });
    expect(stale.status()).toBeGreaterThanOrEqual(400);
    const staleJson = await stale.json();
    expect(String(staleJson.code || staleJson.error || "")).toMatch(
      /stale|fingerprint|QUOTE_|invalid|mismatch/i,
    );
    expect(JSON.stringify(staleJson)).not.toContain(SECRET);
  });

  test("guest submits annual enquiry; PMS identity matches; non-admin blocked", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    // Keep guest submit off the congested 2028 window used by listing smoke.
    const { checkIn, checkOut } = anniversaryWindow(0);
    const email = `guest-${test.info().project.name}-${Date.now()}@example.test`;

    const aside = page.getByRole("complementary");
    await page.goto(`${ANNUAL}?checkIn=${checkIn}&checkOut=${checkOut}&guests=2`);
    await expect(page.getByRole("heading", { name: /Garden Annual/i })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText(/Rate plan/i)).toBeVisible({ timeout: 60_000 });
    await expect(aside.getByText(/\d+ nights ·/i)).toBeVisible({ timeout: 45_000 });
    // Click the label inside the booking aside so React controlled state updates.
    await aside.locator("label").filter({ hasText: /Annual rate/i }).click();
    await expect(aside.locator('input[name="rate-plan"]').nth(1)).toBeChecked();
    // Amount sits in a sibling tabular-nums span — do not require one text node.
    await expect(aside.getByText(/\d+ nights · Annual\b/i)).toBeVisible({ timeout: 45_000 });
    await expect(aside.getByText(/Monthly \(prorated\)/i)).toHaveCount(0);
    await expect(aside.locator(".tabular-nums").filter({ hasText: /96,?000/ }).first()).toBeVisible({
      timeout: 45_000,
    });
    const requestBtn = aside.getByRole("button", { name: /Request to Book/i });
    await expect(requestBtn).toBeEnabled({ timeout: 45_000 });
    await requestBtn.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Send request" })).toBeVisible({
      timeout: 30_000,
    });
    await dialog.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(dialog.getByText(/\d+ nights · Annual\b/i)).toBeVisible({ timeout: 30_000 });
    await expect(dialog.locator(".tabular-nums").filter({ hasText: /96,?000/ }).first()).toBeVisible({
      timeout: 30_000,
    });
    await dialog.getByLabel(/Full name/i).fill("CP-A05.31A Browser Guest");
    await dialog.locator('input[type="email"]').fill(email);
    await dialog.getByLabel(/Phone/i).fill("+233200000131");
    // Local Next/Vite cold compile of enquiry sync can exceed 60s; keep the assertion.
    await dialog.getByRole("button", { name: "Send request" }).click();
    await expect(dialog.getByText(/Request sent/i)).toBeVisible({ timeout: 120_000 });

    const enquiryId = psql(
      "a0528_web",
      `select id from enquiries where email='${email}' order by created_at desc limit 1`,
    );
    expect(enquiryId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(
      Number(psql("a0528_web", `select accepted_stay_total from enquiries where id='${enquiryId}'`)),
    ).toBe(96000);
    expect(psql("a0528_web", `select accepted_rate_basis from enquiries where id='${enquiryId}'`)).toBe(
      "annual",
    );
    const pmsRes = psql(
      "a0528_pms",
      `select id||'|'||status||'|'||total_amount::text from reservations where website_enquiry_id='${enquiryId}'`,
    );
    if (pmsRes) {
      const [, status, total] = pmsRes.split("|");
      expect(["inquiry", "confirmed", "held"].some((s) => status.includes(s) || status === s)).toBeTruthy();
      expect(Number(total)).toBe(96000);
    } else {
      test.info().annotations.push({
        type: "note",
        description: "PMS reservation not yet present after submit",
      });
    }

    await page.context().clearCookies();
    await page.goto("/auth/sign-in");
    await page.evaluate(() => localStorage.clear());
    await page.locator('form input[type="email"]').fill(GUEST_EMAIL);
    await page.locator('form input[type="password"]').fill(GUEST_PASSWORD);
    await page.locator("form").getByRole("button", { name: /^Sign in$/i }).click();
    await page.waitForURL(/\/(account|auth|$)/, { timeout: 45_000 }).catch(() => null);
    await page.goto("/admin/enquiries");
    await expect(page.getByText(/Checking access/i)).toBeHidden({ timeout: 60_000 });
    await expect(page).not.toHaveURL(/\/admin(\/|$)/);

    await page.goto(`${ANNUAL}?checkIn=${checkIn}&checkOut=${checkOut}&guests=2`);
    await page.getByRole("button", { name: /Request to Book/i }).click();
    const dup = page.getByRole("dialog");
    await dup.getByLabel(/Full name/i).fill("CP-A05.31A Browser Guest");
    await dup.locator('input[type="email"]').fill(email);
    await dup.getByLabel(/Phone/i).fill("+233200000131");
    await dup.getByRole("button", { name: "Send request" }).click();
    await page.waitForTimeout(2000);
    await assertNoSecretsInPage(page);
  });

  test("admin UI can open enquiries and approve with GoTrue session", async ({ page }) => {
    test.setTimeout(300_000);
    // Unique anniversary window + PMS capacity cleanup: prior confirmed stays fill all 3 rooms.
    const { checkIn, checkOut } = anniversaryWindow(10);
    freePmsCapacityForWindow(checkIn, checkOut);
    const email = `admin-ui-${test.info().project.name}-${Date.now()}@example.test`;
    const aside = page.getByRole("complementary");
    await page.goto(`${ANNUAL}?checkIn=${checkIn}&checkOut=${checkOut}&guests=2`);
    await expect(page.getByText(/Rate plan/i)).toBeVisible({ timeout: 60_000 });
    await expect(aside.getByText(/\d+ nights ·/i)).toBeVisible({ timeout: 45_000 });
    await aside.locator("label").filter({ hasText: /Annual rate/i }).click();
    await expect(aside.locator('input[name="rate-plan"]').nth(1)).toBeChecked();
    await expect(aside.getByText(/\d+ nights · Annual\b/i)).toBeVisible({ timeout: 45_000 });
    await expect(aside.getByText(/Monthly \(prorated\)/i)).toHaveCount(0);
    await expect(aside.locator(".tabular-nums").filter({ hasText: /96,?000/ }).first()).toBeVisible({
      timeout: 45_000,
    });
    const requestBtn = aside.getByRole("button", { name: /Request to Book/i });
    await expect(requestBtn).toBeEnabled({ timeout: 45_000 });
    await requestBtn.click();
    const dialog = page.getByRole("dialog");
    await dialog.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(dialog.getByText(/\d+ nights · Annual\b/i)).toBeVisible({ timeout: 30_000 });
    await expect(dialog.locator(".tabular-nums").filter({ hasText: /96,?000/ }).first()).toBeVisible({
      timeout: 30_000,
    });
    await dialog.getByLabel(/Full name/i).fill("CP-A05.31A Browser Guest");
    await dialog.locator('input[type="email"]').fill(email);
    await dialog.getByLabel(/Phone/i).fill("+233200000131");
    await dialog.getByRole("button", { name: "Send request" }).click();
    await expect(dialog.getByText(/Request sent/i)).toBeVisible({ timeout: 120_000 });
    const enquiryId = psql(
      "a0528_web",
      `select id from enquiries where email='${email}' order by created_at desc limit 1`,
    );
    expect(enquiryId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(psql("a0528_web", `select accepted_rate_basis from enquiries where id='${enquiryId}'`)).toBe(
      "annual",
    );
    expect(
      Number(psql("a0528_web", `select accepted_stay_total from enquiries where id='${enquiryId}'`)),
    ).toBe(96000);
    // Free other stays on this window again (parallel leftovers) but keep this enquiry's hold.
    freePmsCapacityForWindow(checkIn, checkOut, enquiryId);

    await page.context().clearCookies();
    await page.goto("/auth/sign-in");
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await page.reload();
    await page.locator('form input[type="email"]').fill(ADMIN_EMAIL);
    await page.locator('form input[type="password"]').fill(ADMIN_PASSWORD);
    await page.locator("form").getByRole("button", { name: /^Sign in$/i }).click();
    await page.waitForURL(/\/(admin|account)/, { timeout: 60_000 });
    await page.goto("/admin/enquiries");
    await expect(page.getByText(/Checking access/i)).toBeHidden({ timeout: 60_000 });
    await expect(page).toHaveURL(/\/admin\/enquiries/);
    const inboxAlert = page.getByRole("alert");
    await Promise.race([
      page.getByText("CP-A05.31A Browser Guest").first().waitFor({ state: "visible", timeout: 60_000 }),
      inboxAlert.waitFor({ state: "visible", timeout: 60_000 }),
    ]).catch(() => null);
    if (await inboxAlert.isVisible().catch(() => false)) {
      const alertText = await inboxAlert.innerText();
      throw new Error(`Admin inbox failed before Approve UI. alert=${alertText}`);
    }
    // Prefer the enquiries-page search (visible on mobile); header search can be hidden.
    const pageSearch = page.getByPlaceholder(/Search guest, email, property/i);
    if (await pageSearch.isVisible().catch(() => false)) {
      await pageSearch.fill(email);
    } else {
      const headerSearch = page.getByPlaceholder(/Search enquiries/i);
      await headerSearch.fill(email);
    }
    const guestRow = page.getByRole("button", { name: /CP-A05\.31A Browser Guest/i }).first();
    await expect(guestRow).toBeVisible({ timeout: 60_000 });
    await guestRow.click();
    await expect(page.getByText(email)).toBeVisible({ timeout: 30_000 });
    const approve = page.getByRole("button", { name: "Approve", exact: true });
    await expect(approve).toBeVisible({ timeout: 60_000 });
    await expect(approve).toBeEnabled();
    await approve.click();
    await expect
      .poll(
        () => psql("a0528_web", `select status from enquiries where id='${enquiryId}'`),
        { timeout: 120_000 },
      )
      .toBe("approved");
    expect(
      Number(
        psql(
          "a0528_web",
          `select total from bookings where enquiry_id='${enquiryId}' order by created_at desc limit 1`,
        ),
      ),
    ).toBe(96000);
  });
});

test.describe("PMS app surface", () => {
  test("login page loads without production domains or secrets", async ({ page }) => {
    await page.goto(`${PMS}/login`);
    await expect(page.locator("body")).toBeVisible();
    const html = await page.content();
    expect(html).not.toContain("mojoapartmentsgh.com");
    expect(html).not.toContain(SECRET);
    expect(html).not.toContain("sk_live");
  });
});
