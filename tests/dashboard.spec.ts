import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fixtureDay } from "./fixtures";

async function mockDays(page: Page) {
  await page.clock.install({ time: new Date("2026-10-25T12:00:00Z") });
  await page.route("**/api/v1/day?*", (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? "2026-10-25";
    return route.fulfill({ json: fixtureDay(date) });
  });
}
test.beforeEach(({ page }) => mockDays(page));
test("shared selection, tariffs, source dialog and CSV work on a 25-hour day", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Skąd bierze się nasz prąd?" })).toBeVisible();
  await expect(page.getByRole("slider", { name: "Wybierz kwadrans" })).toBeVisible();
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await slider.fill("52");
  await expect(page.locator(".snapshot-heading")).toContainText("12:00–12:15");
  await expect(page.locator(".interval-label")).toHaveText(
    "Średnia 15-minutowa · 12:00–12:15 (UTC+1)",
  );
  await page.getByRole("button", { name: "Stała · G11", exact: true }).click();
  await expect(page.locator(".tariff-explanation")).toContainText("zwykle nie obniża kosztu");
  await page.getByRole("button", { name: "Dynamiczna", exact: true }).click();
  await expect(page.locator(".tariff-explanation")).toContainText("innego indeksu niż RCE");
  await page.getByRole("button", { name: "Dane i metodologia", exact: false }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("Ostatnie skuteczne pobranie");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Pobierz CSV" }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/^prad-polski-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(errors).toEqual([]);
});
test("mobile layout does not overflow and source panel stays usable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Skąd bierze się nasz prąd?" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBeTruthy();
  await page.getByRole("button", { name: "Dane i metodologia", exact: false }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Zamknij panel źródeł" }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
});
test("API failure has an honest retry state", async ({ page }) => {
  await page.route("**/api/v1/day?*", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: '{"error":"unavailable"}',
    }),
  );
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Nie udało się odświeżyć");
  await expect(page.getByRole("button", { name: "Spróbuj ponownie" })).toBeVisible();
  await expect(page.locator(".stats-grid")).toHaveCount(0);
});

test("a malformed quarter grid is rejected before rendering", async ({ page }) => {
  await page.route("**/api/v1/day?*", (route) => {
    const day = fixtureDay();
    day.points.pop();
    return route.fulfill({ json: day });
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("nieoczekiwany format");
  await expect(page.locator(".stats-grid")).toHaveCount(0);
});

for (const scenario of [
  { date: "2026-03-29", count: 92, noon: 44, offset: "UTC+2" },
  { date: "2026-09-14", count: 96, noon: 48, offset: "UTC+2" },
  { date: "2026-10-25", count: 100, noon: 52, offset: "UTC+1" },
]) {
  test(`${scenario.count} quarters preserve synchronized Warsaw noon`, async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Dzień danych").fill(scenario.date);
    const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
    await expect(slider).toHaveAttribute("max", String(scenario.count - 1));
    await slider.fill(String(scenario.noon));
    await expect(page.locator(".interval-label")).toContainText(`12:00–12:15 (${scenario.offset})`);
    await expect(page.locator(".snapshot-heading")).toContainText(
      `12:00–12:15 (${scenario.offset})`,
    );
  });
}

test("repeated hours have distinct visible offsets", async ({ page }) => {
  await page.goto("/");
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await slider.fill("9");
  await expect(page.locator(".interval-label")).toContainText("02:15–02:30 (UTC+2)");
  await slider.fill("13");
  await expect(page.locator(".interval-label")).toContainText("02:15–02:30 (UTC+1)");
});

for (const path of ["/", "/dashboard/"]) {
  test(`the reading link reopens the same autumn quarter from ${path}`, async ({
    page,
    browser,
  }) => {
    const initial = `${path}?date=2026-10-25&start=2026-10-25T00%3A15%3A00Z`;
    await page.goto(initial);
    const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
    await expect(slider).toHaveValue("9");
    await expect(page.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+2)");
    await expect(page.locator(".price-selected")).toContainText("209,00");
    await expect(page).toHaveURL(initial);

    await slider.fill("13");
    const link = page.getByRole("link", { name: "Udostępnij odczyt" });
    await expect(link).toBeVisible();
    const href = (await link.getAttribute("href"))!;
    const shared = new URL(href);
    expect(shared.pathname).toBe(path);
    expect(shared.searchParams.get("date")).toBe("2026-10-25");
    expect(shared.searchParams.get("start")).toBe("2026-10-25T01:15:00.000Z");
    await expect(page).toHaveURL(href);

    const fresh = await browser.newPage();
    try {
      await mockDays(fresh);
      await fresh.goto(href);
      await expect(fresh.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("13");
      await expect(fresh.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+1)");
      await expect(fresh.locator(".price-selected")).toContainText("213,00");
      await fresh.getByRole("button", { name: "Dane i metodologia" }).click();
      await expect(fresh.getByRole("dialog")).toContainText("UTC: 2026-10-25T01:15:00.000Z");
    } finally {
      await fresh.close();
    }
  });
}

test("Back and Forward restore selections without adding entries for hydration or duplicates", async ({
  page,
}) => {
  await page.goto("/?date=2026-10-25&start=2026-10-25T01%3A15%3A00Z");
  const historyLength = () => page.evaluate(() => history.length);
  const initialLength = await historyLength();
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await expect(slider).toHaveValue("13");
  expect(await historyLength()).toBe(initialLength);

  await slider.fill("0");
  const chart = page.getByRole("img", { name: "Rynkowa Cena Energii dla wybranego dnia" });
  await chart.click({ position: { x: 2, y: 10 } });
  expect(await historyLength()).toBe(initialLength + 1);
  await page.getByLabel("Dzień danych").fill("2026-09-14");
  await expect(slider).toHaveValue("95");
  await slider.fill("48");
  await page.goBack();
  await expect(slider).toHaveValue("95");
  await page.goBack();
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-10-25");
  await expect(slider).toHaveValue("0");
  await page.goBack();
  await expect(slider).toHaveValue("13");
  await page.goForward();
  await expect(slider).toHaveValue("0");
  await page.goForward();
  await expect(slider).toHaveValue("95");
  await page.goForward();
  await expect(slider).toHaveValue("48");
});

test("hover previews a quarter without changing the link until a chart click", async ({ page }) => {
  await page.goto("/?date=2026-10-25&start=2026-10-25T01%3A15%3A00Z");
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await expect(slider).toHaveValue("13");
  const initial = page.url();
  const chart = page.getByRole("img", { name: "Rynkowa Cena Energii dla wybranego dnia" });
  await chart.hover({ position: { x: 2, y: 10 } });
  await expect(slider).toHaveValue("0");
  await expect(page).toHaveURL(initial);
  await chart.click({ position: { x: 2, y: 10 } });
  await expect(page.getByRole("link", { name: "Udostępnij odczyt" })).toHaveAttribute(
    "href",
    page.url(),
  );
  await page.goBack();
  await expect(slider).toHaveValue("13");
});

test("fallback and retry keep the requested day and never show another day's readings", async ({
  page,
}) => {
  await page.goto("/?date=2026-09-14&start=2026-10-25T01%3A15%3A00Z");
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
  await expect(slider).toHaveValue("95");

  let unavailable = false;
  await page.route("**/api/v1/day?date=2026-03-29", (route) =>
    unavailable
      ? route.fulfill({ status: 503 })
      : route.fulfill({ json: fixtureDay("2026-03-29") }),
  );
  await page.getByLabel("Dzień danych").fill("2026-03-29");
  await expect(slider).toHaveValue("91");
  await slider.fill("44");
  const intended = page.url();
  await page.goBack();
  await page.goBack();
  await expect(slider).toHaveValue("95");
  unavailable = true;
  await page.goForward();
  await page.goForward();
  await expect(page.getByRole("alert")).toContainText("Nie udało się odświeżyć");
  await expect(page).toHaveURL(intended);
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-03-29");
  await expect(page.locator(".stats-grid")).toHaveCount(0);
  unavailable = false;
  await page.getByRole("button", { name: "Spróbuj ponownie" }).click();
  await expect(slider).toHaveValue("44");
  await expect(page).toHaveURL(intended);
});

test("today follows midnight while a selected historical day stays put", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-24T21:59:50Z"));
  await page.goto("/");
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-10-24");
  await page.clock.setFixedTime(new Date("2026-10-24T22:00:20Z"));
  await page.clock.runFor(30_000);
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-10-25");
  await page.getByLabel("Dzień danych").fill("2026-09-14");
  await page.clock.setFixedTime(new Date("2026-10-25T23:01:00Z"));
  await page.clock.runFor(30_000);
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
});

test("failed date changes never relabel the previous day's measurements", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".stats-grid")).toBeVisible();
  await page.route("**/api/v1/day?date=2026-09-14", (route) => route.fulfill({ status: 503 }));
  await page.getByLabel("Dzień danych").fill("2026-09-14");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator(".stats-grid")).toHaveCount(0);
});

test("mobile design remains readable at narrow widths", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".stats-grid")).toBeVisible();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    await expect(page.locator(".snapshot-date")).toBeVisible();
  }
});

test("hourly generation keeps its original interval when selecting a quarter", async ({ page }) => {
  await page.route("**/api/v1/day?*", (route) => {
    const day = fixtureDay();
    day.points = day.points.map((point, index) => {
      const first = day.points[Math.floor(index / 4) * 4];
      const last = day.points[Math.floor(index / 4) * 4 + 3];
      return { ...point, generationStart: first?.start ?? null, generationEnd: last?.end ?? null };
    });
    return route.fulfill({ json: day });
  });
  await page.goto("/");
  await page.getByRole("slider", { name: "Wybierz kwadrans" }).fill("53");
  await expect(page.locator(".snapshot-heading")).toContainText("12:15–12:30");
  await expect(page.locator(".interval-label")).toHaveText(
    "Średnia godzinowa · 12:00–13:00 (UTC+1)",
  );
  await expect(page.locator(".mix-panel")).toContainText("Średnia godzinowa · 12:00–13:00");
  await expect(page.locator(".stat").first()).toContainText("Średnia godzinowa · 12:00–13:00");
  await page.reload();
  await expect(page.locator(".snapshot-heading")).toContainText("12:15–12:30");
  await expect(page.locator(".interval-label")).toHaveText(
    "Średnia godzinowa · 12:00–13:00 (UTC+1)",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBeTruthy();
});

test("a failed snapshot write keeps the fresh delivery label", async ({ page }) => {
  const day = fixtureDay();
  const source = day.sources[0];
  if (!source) throw new Error("Missing generation source");
  source.error = "Dane pobrano, ale nie udało się zapisać lokalnej kopii.";
  await page.route("**/api/v1/day?*", (route) => route.fulfill({ json: day }));
  await page.goto("/");
  await page.getByRole("button", { name: "Sprawdź źródła" }).click();
  const card = page.locator('[data-source="generation"]');
  await expect(card).toContainText("Odpowiedź źródła");
  await expect(card).toContainText(source.error);
});
