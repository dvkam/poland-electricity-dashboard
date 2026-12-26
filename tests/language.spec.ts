import { expect, test } from "@playwright/test";
import { fixtureDay } from "./fixtures";
import { languageKey } from "../src/language";

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-25T12:00:00Z") });
  await page.route("**/api/v1/day?*", (route) => {
    const day = fixtureDay();
    const source = day.sources[0]!;
    source.endpoint = "https://www.energy-charts.info/charts/power/data/pl/month_2026_10.json";
    source.providerGeneratedAt = "2026-10-25T09:29:09.173Z";
    source.cached = true;
    source.error = "Źródło zwróciło HTTP 503.";
    return route.fulfill({ json: day });
  });
});

test("Polish browsers start in Polish and remember a switch to English", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Energia elektryczna w Polsce");
  await expect(page.locator("html")).toHaveAttribute("lang", "pl");
  await page.getByRole("button", { name: "EN · Switch to English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.reload();
  await expect(page.locator("h1")).toHaveText("Electricity in Poland");
});

test.describe("international audience", () => {
  test.use({ locale: "de-DE", timezoneId: "America/Los_Angeles" });
  test("a language switch keeps the Warsaw reading and the current data", async ({ page }) => {
    let requests = 0;
    page.on("request", (request) => {
      if (request.url().includes("/api/v1/day")) requests++;
    });
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page).toHaveTitle(/generation, demand/);
    await expect(page.locator("h1")).toHaveText("Electricity in Poland");
    await page.getByRole("slider", { name: "Select a 15-minute interval" }).fill("12");
    await expect(page.locator(".snapshot-heading")).toContainText("02:00–02:15 (UTC+1)");
    await page.getByRole("button", { name: "G11 · single rate" }).click();
    await page.locator('[data-command="timeline.view"]').last().click();
    await expect(page.locator(".tariff-explanation")).toContainText("One rate all day");
    await expect(page.locator(".stats-grid")).toContainText("19.00");
    await page.getByRole("button", { name: "Data and methodology" }).click();
    const card = page.locator('[data-source="generation"]');
    await expect(card).toContainText("monthly Energy-Charts graph");
    await expect(card.locator("time")).toHaveAttribute("datetime", "2026-10-25T09:29:09.173Z");
    await expect(card).toContainText("Last available copy");
    await expect(card).toContainText("The source returned HTTP 503.");
    await page.getByRole("button", { name: "Close sources" }).click();
    const previous = await page.evaluate(() => window.dashboard.getState());
    const before = requests;
    const link = page.url();
    await page.getByRole("button", { name: "PL · Przełącz na polski" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "pl");
    await expect(page.locator(".stats-grid")).toContainText("19,00");
    await expect(page.locator(".tariff-explanation")).toContainText("Jedna stawka");
    expect(await page.evaluate(() => window.dashboard.getState())).toEqual({
      ...previous,
      language: "pl",
    });
    expect(page.url()).toBe(link);
    expect(requests).toBe(before);
    await page.reload();
    await expect(page.locator(".snapshot-heading")).toContainText("02:00–02:15 (UTC+1)");
    await expect(page.locator("html")).toHaveAttribute("lang", "pl");
  });
  test("small screens fit both languages with storage blocked", async ({ page }) => {
    await page.addInitScript(() =>
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("Disabled", "SecurityError");
        },
      }),
    );
    await page.goto("/");
    await expect(page.locator(".stats-grid")).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    for (const language of ["en", "pl"]) {
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      for (const width of [320, 360, 390, 768, 900, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      }
      await page.locator(".language-toggle").click();
    }
  });
  test("invalid preferences fall back to the browser and errors translate without retrying", async ({
    page,
  }) => {
    await page.addInitScript((key) => localStorage.setItem(key, "unsupported"), languageKey);
    await page.route("**/api/v1/day?*", (route) => route.fulfill({ status: 503 }));
    await page.goto("/");
    await expect(page.getByRole("alert")).toContainText("Could not load the data.");
    await page.evaluate(() => window.dashboard.dispatch({ type: "language.set", language: "pl" }));
    await expect(page.getByRole("alert")).toContainText("Nie udało się pobrać danych.");
  });
});
