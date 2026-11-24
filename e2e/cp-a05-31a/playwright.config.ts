import { defineConfig, devices } from "@playwright/test";

const WEB = process.env.CP_A05_31A_WEB_URL || "http://127.0.0.1:18182";
const PMS = process.env.CP_A05_31A_PMS_URL || "http://127.0.0.1:18300";

export default defineConfig({
  testDir: ".",
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["html", { open: "never", outputFolder: "../../test-results/cp-a05-31a-report" }]],
  outputDir: "../../test-results/cp-a05-31a",
  use: {
    baseURL: WEB,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    // Chromium mobile (avoid WebKit download for zero-cost local runs).
    { name: "mobile", use: { ...devices["Pixel 5"] } },
  ],
  metadata: { pmsURL: PMS },
});
