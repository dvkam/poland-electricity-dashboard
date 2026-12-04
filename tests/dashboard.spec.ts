import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fixtureDay } from "./fixtures";

async function setUpDashboard(page: Page) {
  await page.clock.install({ time: new Date("2026-10-25T12:00:00Z") });
  await page.route("**/api/v1/day?*", (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? "2026-10-25";
    return route.fulfill({ json: fixtureDay(date) });
  });
}

test.beforeEach(async ({ page }) => setUpDashboard(page));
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

const autumnDay = "2026-10-25";
const firstOccurrence = "2026-10-25T00:15:00.000Z";
const secondOccurrence = "2026-10-25T01:15:00.000Z";
const previousDay = "2026-09-14";

function readingUrl(path: string, date: string, start?: string) {
  return path + "?" + new URLSearchParams(start === undefined ? { date } : { date, start });
}

for (const path of ["/", "/electricity/dashboard/"]) {
  test(`reading links round-trip both autumn occurrences at ${path}`, async ({
    page,
    browser,
    baseURL,
  }) => {
    await page.goto(readingUrl(path, autumnDay, firstOccurrence));
    const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
    const share = page.getByRole("link", { name: "Udostępnij odczyt" });
    await expect(slider).toHaveValue("9");
    await expect(page.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+2)");
    await expect(share).toHaveAttribute(
      "href",
      new URL(readingUrl(path, autumnDay, firstOccurrence), baseURL).href,
    );

    await slider.fill("13");
    const secondUrl = new URL(readingUrl(path, autumnDay, secondOccurrence), baseURL).href;
    await expect(share).toBeVisible();
    await expect(share).toHaveAttribute("href", secondUrl);
    await expect(page).toHaveURL(secondUrl);
    const fresh = await browser.newPage();
    try {
      await setUpDashboard(fresh);
      await fresh.goto(secondUrl);
      await expect(fresh.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("13");
      await expect(fresh.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+1)");
    } finally {
      await fresh.close();
    }
  });
}

test("a linked quarter supplies the reading panels while hourly generation keeps its source boundaries", async ({
  page,
}) => {
  const day = fixtureDay();
  const point = day.points[13]!;
  Object.assign(point, {
    generationStart: day.points[12]!.start,
    generationEnd: day.points[15]!.end,
    generation: { ...point.generation, solar: 4320 },
    demandMw: 23210,
    generationMw: 21540,
    renewablePercent: 67,
    netImportMw: -1780,
    rcePlnMwh: 456.78,
    guidance: 2,
  });
  await page.route("**/api/v1/day?*", (route) => route.fulfill({ json: day }));
  await page.goto(readingUrl("/", autumnDay, secondOccurrence));
  const sourceHour = "Średnia godzinowa · 02:00–03:00 (UTC+1)";
  await expect(page.locator(".stat-value")).toHaveText([
    "23,21GW",
    "21,54GW",
    "67,0%",
    "456,78zł/MWh",
  ]);
  await expect(page.locator(".stat").first()).toContainText(sourceHour);
  await expect(page.locator(".interval-label")).toHaveText(sourceHour);
  await expect(page.locator(".mix-panel")).toContainText(sourceHour);
  await expect(page.locator(".mix-panel")).toContainText("4,32 GW");
  await expect(page.locator(".flow-summary")).toContainText("1,78");
  await expect(page.locator(".flow-summary")).toContainText("eksport netto z Polski");
  await expect(page.locator(".price-selected")).toContainText("456,78");
  await expect(page.locator(".guidance")).toContainText("Zalecane oszczędzanie");
  await page.getByRole("button", { name: /Dane i metodologia/ }).click();
  await expect(page.getByRole("dialog")).toContainText("02:15–02:30 (UTC+1)");
  await expect(page.getByRole("dialog")).toContainText(sourceHour);
  await expect(page.getByRole("dialog")).toContainText(secondOccurrence);
});

test("browser history restores date and quarter without adding entries on hydration or re-selection", async ({
  page,
}) => {
  await page.goto("/");
  const initialLength = await page.evaluate(() => history.length);
  const firstUrl = readingUrl("/", autumnDay, firstOccurrence);
  await page.goto(firstUrl);
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  const date = page.getByLabel("Dzień danych");
  await expect(slider).toHaveValue("9");
  expect(await page.evaluate(() => history.length)).toBe(initialLength + 1);
  await slider.fill("13");
  const secondUrl = readingUrl("/", autumnDay, secondOccurrence);
  await expect(page).toHaveURL(secondUrl);
  const selectedPriceBar = page.locator('.price-chart rect[fill="#cf3346"]');
  await selectedPriceBar.click();
  expect(await page.evaluate(() => history.length)).toBe(initialLength + 2);
  await date.fill(previousDay);
  await expect(page).toHaveURL(readingUrl("/", previousDay));
  await expect(slider).toHaveValue("95");
  await slider.fill("48");
  const noonUrl = readingUrl("/", previousDay, "2026-09-14T10:00:00.000Z");
  await expect(page).toHaveURL(noonUrl);

  await page.goBack();
  await expect(date).toHaveValue(previousDay);
  await expect(slider).toHaveValue("95");
  await page.goBack();
  await expect(page).toHaveURL(secondUrl);
  await expect(date).toHaveValue(autumnDay);
  await expect(slider).toHaveValue("13");
  await page.goBack();
  await expect(page).toHaveURL(firstUrl);
  await expect(slider).toHaveValue("9");
  await page.goForward();
  await expect(slider).toHaveValue("13");
  await page.goForward();
  await expect(date).toHaveValue(previousDay);
  await expect(slider).toHaveValue("95");
  await page.goForward();
  await expect(page).toHaveURL(noonUrl);
  await expect(slider).toHaveValue("48");
});

test("charts commit explicit clicks, not pointer movements", async ({ page }) => {
  await page.goto(readingUrl("/", autumnDay, secondOccurrence));
  const chart = page.locator(".chart-container svg");
  const priceBar = page.locator(".price-chart rect").nth(9);
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await priceBar.hover();
  await expect(slider).toHaveValue("13");
  await priceBar.click();
  await expect(slider).toHaveValue("9");
  await expect(page).toHaveURL(readingUrl("/", autumnDay, firstOccurrence));

  const bounds = (await chart.boundingBox())!;
  const width = await chart.evaluate((svg: SVGSVGElement) => svg.viewBox.baseVal.width);
  const position = { x: ((46 + ((width - 60) / 100) * 13.5) / width) * bounds.width, y: 30 };
  await chart.hover({ position });
  await expect(slider).toHaveValue("9");
  await chart.click({ position });
  await expect(slider).toHaveValue("13");
  await expect(page).toHaveURL(readingUrl("/", autumnDay, secondOccurrence));
});

for (const [label, start] of [
  ["missing", undefined],
  ["malformed", "not-a-timestamp"],
  ["off-grid", "2026-09-14T10:01:00Z"],
  ["out-of-day", "2026-09-14T22:00:00Z"],
] as const) {
  test(`a valid date with a ${label} start uses that day's default reading`, async ({ page }) => {
    await page.goto(readingUrl("/", previousDay, start));
    await expect(page.getByLabel("Dzień danych")).toHaveValue(previousDay);
    await expect(page.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("95");
    await expect(page.getByRole("link", { name: "Udostępnij odczyt" })).toHaveAttribute(
      "href",
      /date=2026-09-14&start=2026-09-14T21%3A45%3A00\.000Z$/,
    );
  });
}

test("an invalid linked date uses the initial Warsaw day and its default quarter", async ({
  page,
}) => {
  await page.goto(readingUrl("/", "2026-02-30", secondOccurrence));
  await expect(page.getByLabel("Dzień danych")).toHaveValue(autumnDay);
  await expect(page.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("55");
});

test("a failed linked day keeps the intended reading visible for retry", async ({ page }) => {
  const linked = readingUrl("/", previousDay, "2026-09-14T10:15:00.000Z");
  await page.goto(linked);
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await expect(slider).toHaveValue("49");
  await page.getByLabel("Dzień danych").fill(autumnDay);
  await expect(slider).toHaveValue("55");
  await page.route("**/api/v1/day?date=2026-09-14", (route) => route.fulfill({ status: 503 }), {
    times: 1,
  });
  await page.goBack();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(linked);
  await expect(page.getByLabel("Dzień danych")).toHaveValue(previousDay);
  await expect(page.locator(".snapshot-heading")).toContainText("12:15–12:30 (UTC+2)");
  await expect(page.locator(".stats-grid")).toHaveCount(0);
  await expect(slider).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Udostępnij odczyt" })).toBeVisible();
  await page.getByRole("button", { name: "Spróbuj ponownie" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(slider).toHaveValue("49");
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
