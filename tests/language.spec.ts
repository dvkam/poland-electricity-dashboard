import { expect, test } from "@playwright/test";
import { fixtureDay, fixturePseDay } from "./fixtures";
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

test("PSE fuel and demand coverage stay separate through selection and translation", async ({
  page,
}) => {
  const day = fixturePseDay();
  const source = day.sources[0]!;
  source.error = source.demandError = "Źródło zwróciło HTTP 503.";
  await page.route("**/api/v1/day?*", (route) => route.fulfill({ json: day }));
  await page.goto("/");
  const slider = page.locator("#timeline-slider");
  const stats = page.locator(".stat");
  await expect(slider).toHaveValue("55");
  await expect(stats.nth(0)).toContainText("—");
  await expect(stats.nth(0)).toContainText("12:30–12:45 (UTC+1)");
  await expect(stats.nth(1)).toContainText("Wstępna suma");
  await expect(stats.nth(2)).toContainText("Wiatr i słońce");
  await expect(stats.nth(2)).toContainText("4,00");
  await expect(page.locator("body")).not.toContainText(/Energy-Charts|Produkcja netto/);
  await slider.fill("54");
  await expect(stats.nth(0)).toContainText("20,00");
  await page.locator(".language-toggle").click();
  await expect(slider).toHaveValue("54");
  await expect(stats.nth(0)).toContainText("20.00");
  await expect(stats.nth(1)).toContainText("Provisional sum");
  await expect(page.locator(".warning-banner")).toContainText("PSE · demand");
  await expect(page.locator(".warning-banner")).not.toContainText("generation");
  await expect(page.locator(".mix-panel")).toContainText("Pumped storage");
  await expect(page.locator(".stories-grid")).toContainText("Peak wind and solar output combined");
  await expect(page.locator(".stories-grid .story").nth(1)).toContainText("4.00 GW");
  await page.getByText("Data coverage", { exact: true }).click();
  await expect(page.locator(".coverage-feed").filter({ hasText: "Demand" })).toContainText(
    "13.75 of 25 hours",
  );
  await expect(page.locator(".coverage-feed").filter({ hasText: "Fuel sum" })).toContainText(
    "14 of 25 hours",
  );
  await page.locator('[data-command="interval.latest"]').click();
  await expect(slider).toHaveValue("55");
  await stats.nth(0).click();
  const card = page.locator('[data-source="generation"]');
  await expect(card).toContainText("Last available copy");
  await expect(card.locator(".source-error")).toHaveText("The source returned HTTP 503.");
  await expect(card.getByRole("link", { name: "Open demand report" })).toHaveAttribute(
    "href",
    source.demandEndpoint!,
  );
  await expect(card.getByRole("link", { name: "Open fuel report" })).toHaveAttribute(
    "href",
    source.endpoint,
  );
  await expect(page.locator("body")).not.toContainText(
    /Energy-Charts|Net generation|Fraunhofer|ENTSO-E/,
  );
});

test("demand remains selectable when the PSE fuel report fails", async ({ page }) => {
  const day = fixturePseDay();
  const source = day.sources[0]!;
  source.error = source.fuelError = "Źródło zwróciło HTTP 503.";
  source.fetchedAt = null;
  const empty = day.points[56]!;
  for (const point of day.points) {
    point.generationStart = point.generationEnd = point.generationMw = null;
    point.generation = empty.generation;
  }
  await page.route("**/api/v1/day?*", (route) => route.fulfill({ json: day }));
  await page.goto("/");
  await expect(page.locator("#timeline-slider")).toHaveValue("54");
  await expect(page.locator(".status-strip")).toContainText("12:30–12:45 (UTC+1)");
  await page.locator(".language-toggle").click();
  await expect(page.locator(".warning-banner")).toContainText("PSE");
  await expect(page.locator(".stat").nth(0)).toContainText("20.00");
  await expect(page.locator(".stat").nth(1)).toContainText("—");
  await expect(page.locator("body")).not.toContainText("Energy-Charts");
});
