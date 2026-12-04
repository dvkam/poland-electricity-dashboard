import { defineConfig } from "@playwright/test";

const base = process.env["AUDIT_BASE"] ?? "/";
export default defineConfig({
  testDir: "./tests",
  testMatch: ".audit-probes.spec.ts",
  timeout: 9000,
  expect: { timeout: 1700 },
  retries: 0,
  workers: 1,
  use: { browserName: "chromium", baseURL: "http://127.0.0.1:4173" },
  webServer: {
    command: "npm run preview -- --base " + base,
    url: "http://127.0.0.1:4173" + base,
  },
});
