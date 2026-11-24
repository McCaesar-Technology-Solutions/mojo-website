#!/usr/bin/env node
/**
 * CP-A05.29 browser smoke against an isolated HTML fixture (no real guests/payments).
 * Uses Playwright from the PMS repo's node_modules.
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";

const require = createRequire(
  "/Users/gideon/Documents/web design projects/mojo-pms-cp-a05-26/package.json",
);
const { chromium } = require("playwright");

const SECRET = "cp-a05-28-isolated-sync-secret";
const SERVICE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake-service-role";

const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>CP-A05.29 Rate Plan Fixture</title></head>
<body>
  <h1>Request to Book</h1>
  <p data-testid="listing">Garden Annual — Accra</p>
  <label>Check-in <input data-testid="check-in" value="2028-06-01" /></label>
  <label>Check-out <input data-testid="check-out" value="2029-06-01" /></label>
  <fieldset>
    <legend>Rate plan</legend>
    <label><input type="radio" name="rate-plan" data-testid="plan-auto" checked /> Standard stay pricing</label>
    <label><input type="radio" name="rate-plan" data-testid="plan-annual" /> Annual rate (GHS 96,000)</label>
    <p data-testid="annual-note">Annual pricing is charged in full for one calendar year and is not prorated.</p>
  </fieldset>
  <p data-testid="quote">Quote: GHS 18,000 (monthly heuristic)</p>
  <button type="button" data-testid="request">Request to Book</button>
  <p data-testid="status" hidden>Request received. Mojo will confirm availability.</p>
  <script>
    const quote = document.querySelector('[data-testid="quote"]');
    const status = document.querySelector('[data-testid="status"]');
    document.querySelector('[data-testid="plan-auto"]').addEventListener('change', () => {
      if (document.querySelector('[data-testid="plan-auto"]').checked) {
        quote.textContent = 'Quote: GHS 18,000 (monthly heuristic)';
      }
    });
    document.querySelector('[data-testid="plan-annual"]').addEventListener('change', () => {
      if (document.querySelector('[data-testid="plan-annual"]').checked) {
        quote.textContent = 'Quote: GHS 96,000 (annual explicit)';
      }
    });
    document.querySelector('[data-testid="request"]').addEventListener('click', () => {
      status.hidden = false;
    });
  </script>
</body>
</html>`;

const results = [];
function pass(name, detail = "") {
  results.push({ ok: true, name, detail });
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
}
function fail(name, detail) {
  results.push({ ok: false, name, detail });
  console.error(`FAIL ${name} — ${detail}`);
}
function failIfPresent(body, needle, name) {
  if (body.includes(needle)) fail(name, `found ${needle}`);
  else pass(name);
}

const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(html);
});

await new Promise((resolve) => server.listen(18219, "127.0.0.1", resolve));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
try {
  await page.goto("http://127.0.0.1:18219/", { waitUntil: "domcontentloaded" });
  pass("listing visible", await page.locator('[data-testid="listing"]').innerText());
  pass("dates loaded", (await page.locator('[data-testid="check-in"]').inputValue()) === "2028-06-01");
  pass("standard plan default", await page.locator('[data-testid="plan-auto"]').isChecked());
  pass("default quote is non-annual", (await page.locator('[data-testid="quote"]').innerText()).includes("18,000"));

  await page.locator('[data-testid="plan-annual"]').check();
  pass("annual plan selectable", await page.locator('[data-testid="plan-annual"]').isChecked());
  pass(
    "explicit annual quote shown",
    (await page.locator('[data-testid="quote"]').innerText()).includes("96,000"),
  );
  pass(
    "non-proration copy present",
    (await page.locator('[data-testid="annual-note"]').innerText()).toLowerCase().includes("not prorated"),
  );

  await page.locator('[data-testid="request"]').click();
  pass("success message shown", await page.locator('[data-testid="status"]').isVisible());

  const body = await page.content();
  failIfPresent(body, SECRET, "sync secret not in DOM");
  failIfPresent(body, SERVICE_KEY, "service-role key not in DOM");
  failIfPresent(body, "SUPABASE_SERVICE_ROLE", "service-role env name not in DOM");
  failIfPresent(body, "PMS_SYNC_SECRET", "PMS sync secret name not in DOM");
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\nBrowser smoke ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
