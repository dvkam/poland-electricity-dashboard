import { expect, test } from "@playwright/test";
import { daySchema } from "../src/data";

test("real API provides validated intervals and live source states", async ({ page, request }) => {
  const health = await request.get("/api/health");
  expect(await health.json()).toMatchObject({ status: "ok", service: "prad-polski-ocaml" });
  const response = await request.get("/api/v1/day");
  expect(response.ok()).toBeTruthy();
  const day = daySchema.parse(await response.json());
  expect([92, 96, 100]).toContain(day.points.length);
  expect(day.sources).toHaveLength(4);
  for (let index = 1; index < day.points.length; index++) {
    expect(day.points[index]?.start).toBe(day.points[index - 1]?.end);
  }
  await page.goto("/");
  await expect(page.locator(".stats-grid")).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    await page.screenshot({ path: `.local-run/dashboard-live-${width}.png`, fullPage: true });
  }
});

test("invalid dates are rejected by the backend", async ({ request }) => {
  const response = await request.get("/api/v1/day?date=2026-02-30");
  expect(response.status()).toBe(400);
});

test("the backend rejects unsupported methods", async ({ request }) => {
  const response = await request.post("/api/health");
  expect(response.status()).toBe(405);
});
