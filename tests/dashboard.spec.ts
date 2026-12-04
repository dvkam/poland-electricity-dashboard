import { expect, test } from "@playwright/test";
import { fixtureDay } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-25T12:00:00Z") });
  await page.route("**/api/v1/day?*", (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? "2026-10-25";
    return route.fulfill({ json: fixtureDay(date) });
  });
});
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

for (const path of ["/", "/power/"]) {
  test(`a share link at ${path} restores the chosen UTC quarter in a fresh browser`, async ({
    browser,
    page,
  }) => {
    await page.goto(path);
    const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
    const link = page.getByRole("link", { name: "Udostępnij odczyt", exact: true });
    const fresh = await browser.newPage();
    try {
      await fresh.clock.install({ time: new Date("2026-10-25T12:00:00Z") });
      await fresh.route("**/api/v1/day?*", (route) => route.fulfill({ json: fixtureDay() }));
      for (const { index, start, offset, price } of [
        { index: "9", start: "00:15", offset: "UTC+2", price: "209,00" },
        { index: "13", start: "01:15", offset: "UTC+1", price: "213,00" },
      ]) {
        await slider.fill(index);
        const href = new URL((await link.getAttribute("href"))!);
        expect(href.pathname).toBe(path);
        expect(href.searchParams.get("date")).toBe("2026-10-25");
        expect(href.searchParams.get("start")).toBe(`2026-10-25T${start}:00.000Z`);
        await fresh.goto(href.href);
        await expect(fresh.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue(index);
        await expect(fresh.locator(".snapshot-heading")).toContainText(`02:15–02:30 (${offset})`);
        await expect(fresh.locator(".price-selected")).toContainText(price);
        await expect(fresh.locator(".stat-value").last()).toContainText(price);
        await fresh.getByRole("button", { name: "Dane i metodologia", exact: false }).click();
        await expect(fresh.getByRole("dialog")).toContainText(`UTC: 2026-10-25T${start}:00.000Z`);
      }
    } finally {
      await fresh.close();
    }
  });
}

test("history restores day and quarter changes without duplicating the hydrated quarter", async ({
  page,
}) => {
  const hydrated = "/?date=2026-10-25&start=2026-10-25T00:15:00Z";
  await page.goto(hydrated);
  const historyLength = () => page.evaluate(() => window.history.length);
  const initialLength = await historyLength();
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  const date = page.getByLabel("Dzień danych");
  await expect(slider).toHaveValue("9");
  await expect(page).toHaveURL(hydrated);
  expect(await historyLength()).toBe(initialLength);

  const repeatedHour = page.locator(".price-chart rect").nth(13);
  await repeatedHour.hover();
  await expect(slider).toHaveValue("9");
  await expect(page).toHaveURL(hydrated);
  await repeatedHour.click();
  const selectedUrl = page.url();
  expect(new URL(selectedUrl).searchParams.get("start")).toBe("2026-10-25T01:15:00.000Z");
  expect(await historyLength()).toBe(initialLength + 1);
  await repeatedHour.click();
  expect(await historyLength()).toBe(initialLength + 1);
  await slider.press("ArrowRight");
  await page.goBack();
  await expect(page).toHaveURL(selectedUrl);
  await repeatedHour.click();
  expect(await historyLength()).toBe(initialLength + 2);
  await page.goForward();
  await expect(slider).toHaveValue("14");
  await page.goBack();

  await date.fill("2026-09-14");
  await expect(slider).toHaveValue("95");
  expect(new URL(page.url()).searchParams.get("date")).toBe("2026-09-14");
  expect(new URL(page.url()).searchParams.has("start")).toBe(false);
  await slider.fill("10");
  await expect(page.locator(".price-selected")).toContainText("42,00");
  await page.goBack();
  await expect(slider).toHaveValue("95");
  await page.goBack();
  await expect(date).toHaveValue("2026-10-25");
  await expect(slider).toHaveValue("13");
  await page.goBack();
  await expect(page).toHaveURL(hydrated);
  await expect(slider).toHaveValue("9");
  await page.goForward();
  await expect(slider).toHaveValue("13");
  await page.goForward();
  await expect(date).toHaveValue("2026-09-14");
  await expect(slider).toHaveValue("95");
  await page.goForward();
  await expect(slider).toHaveValue("10");
});

test("invalid link parameters fall back to existing defaults without rewriting the URL", async ({
  page,
}) => {
  for (const query of ["", "&start=bad", "&start=2026-09-15T00:00:00Z"]) {
    const url = "/?date=2026-09-14" + query;
    await page.goto(url);
    await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
    await expect(page.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("95");
    await expect(page).toHaveURL(url);
  }
  await page.goto("/?date=2026-02-30&start=2026-10-25T00:15:00Z");
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-10-25");
  await expect(page.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("55");
});

test("a linked quarter remains selected after a failed day load and retry", async ({ page }) => {
  const linked = "/?date=2026-10-25&start=2026-10-25T01:15:00Z";
  let failing = false;
  await page.route("**/api/v1/day?date=2026-10-25", (route) =>
    failing ? route.fulfill({ status: 503 }) : route.fulfill({ json: fixtureDay() }),
  );
  await page.goto(linked);
  const date = page.getByLabel("Dzień danych");
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await expect(slider).toHaveValue("13");
  await date.fill("2026-09-14");
  await expect(slider).toHaveValue("95");
  failing = true;
  await page.goBack();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(date).toHaveValue("2026-10-25");
  await expect(page).toHaveURL(linked);
  await expect(page.locator(".stats-grid")).toHaveCount(0);
  failing = false;
  await page.getByRole("button", { name: "Spróbuj ponownie" }).click();
  await expect(slider).toHaveValue("13");
  await expect(page).toHaveURL(linked);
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
