import { defineConfig } from "@playwright/test";
const webkit = process.env["PLAYWRIGHT_BROWSER"] === "webkit";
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
    baseURL: "http://127.0.0.1:5173",
    browserName: webkit ? "webkit" : "chromium",
    channel: webkit || process.env["PLAYWRIGHT_CHANNEL"] === "chromium" ? undefined : "msedge",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  reporter: [["list"]],
});
