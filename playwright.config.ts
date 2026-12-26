import { defineConfig } from "@playwright/test";
const requested = process.env["PLAYWRIGHT_BROWSER"];
const browserName = requested ?? "chromium";
if (browserName !== "chromium" && browserName !== "webkit" && browserName !== "firefox") {
  throw new Error("PLAYWRIGHT_BROWSER must be chromium, firefox or webkit");
}
export default defineConfig({
  ...(process.env["REPLAY_ONLY"]
    ? {
        webServer: {
          command: "pnpm run dev",
          url: "http://127.0.0.1:5173",
          reuseExistingServer: true,
        },
      }
    : {}),
  testDir: "./tests",
  outputDir: "./test-results",
  timeout: 90_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  use: {
    locale: "pl-PL",
    baseURL: "http://127.0.0.1:5173",
    browserName,
    // Full Chromium and its standalone headless shell handle background tabs differently.
    channel:
      browserName !== "chromium"
        ? undefined
        : requested || process.env["PLAYWRIGHT_CHANNEL"] === "chromium"
          ? "chromium"
          : "msedge",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  reporter: [["list"]],
});
