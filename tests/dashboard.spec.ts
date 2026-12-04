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

test("a share link reopens the same quarter in a fresh context under a prefix", async ({
  page,
  browser,
}) => {
  const path = "/electricity/dashboard/";
  await page.goto(path);
  await page.getByRole("slider", { name: "Wybierz kwadrans" }).fill("9");
  const share = page.getByRole("link", { name: "Udostępnij odczyt", exact: true });
  const href = new URL((await share.getAttribute("href"))!);
  expect(href.pathname).toBe(path);
  expect(href.searchParams.get("date")).toBe("2026-10-25");
  expect(href.searchParams.get("start")).toBe("2026-10-25T00:15:00.000Z");
  await expect(page).toHaveURL(href.href);

  const fresh = await browser.newPage();
  try {
    await fresh.clock.install({ time: new Date("2026-10-26T12:00:00Z") });
    const day = fixtureDay();
    Object.assign(day.points[9]!, {
      generationStart: "2026-10-25T00:00:00Z",
      generationEnd: "2026-10-25T01:00:00Z",
    });
    await fresh.route("**/api/v1/day?date=2026-10-25", (route) => route.fulfill({ json: day }));
    await fresh.goto(href.href);
    await expect(fresh.getByLabel("Dzień danych")).toHaveValue("2026-10-25");
    await expect(fresh.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("9");
    await expect(fresh.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+2)");
    await expect(fresh.locator(".interval-label")).toHaveText(
      "Średnia godzinowa · 02:00 UTC+2–02:00 UTC+1",
    );
    await expect(fresh.locator(".price-selected")).toContainText("209,00");
    await fresh.getByRole("button", { name: "Źródło i definicja RCE" }).click();
    await expect(fresh.getByRole("dialog")).toContainText("2026-10-25T00:15:00.000Z");
  } finally {
    await fresh.close();
  }
});

test("Back and Forward restore dates and both occurrences of the repeated quarter", async ({
  page,
}) => {
  await page.goto("/");
  const defaultLength = await page.evaluate(() => history.length);
  await page.goto("/?date=2026-10-25&start=2026-10-25T00:15:00Z");
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await expect(slider).toHaveValue("9");
  const initialLength = await page.evaluate(() => history.length);
  expect(initialLength).toBe(defaultLength + 1);
  await slider.fill("13");
  await expect(page.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+1)");
  const href = new URL(
    (await page.getByRole("link", { name: "Udostępnij odczyt" }).getAttribute("href"))!,
  );
  expect(href.pathname).toBe("/");
  expect(href.searchParams.get("start")).toBe("2026-10-25T01:15:00.000Z");
  await expect(page).toHaveURL(href.href);
  const chart = page.getByRole("img", { name: /Wykres produkcji i zapotrzebowania/ });
  const selectedX = await chart.evaluate((element: SVGSVGElement) => {
    const box = element.getBoundingClientRect();
    const { width } = element.viewBox.baseVal;
    return box.left + ((46 + 13.5 * ((width - 46 - 14) / 100)) / width) * box.width;
  });
  await chart.dispatchEvent("pointermove", { clientX: selectedX });
  expect(await page.evaluate(() => history.length)).toBe(initialLength + 1);
  await page.getByLabel("Dzień danych").fill("2026-09-14");
  await expect(slider).toHaveValue("95");
  await slider.fill("48");
  await expect(page).toHaveURL(/date=2026-09-14&start=2026-09-14T10%3A00%3A00.000Z$/);

  await page.goBack();
  await expect(slider).toHaveValue("95");
  await page.goBack();
  await expect(slider).toHaveValue("13");
  await page.goBack();
  await expect(slider).toHaveValue("9");
  await page.goForward();
  await expect(slider).toHaveValue("13");
  await page.goForward();
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
  await page.goForward();
  await expect(slider).toHaveValue("48");
});

test("invalid starts keep the linked date's default while invalid dates use today", async ({
  page,
}) => {
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  const date = page.getByLabel("Dzień danych");
  for (const query of [
    "",
    "&start=not-a-timestamp",
    "&start=2026-09-14T10:01:00Z",
    "&start=2026-09-14T22:00:00Z",
  ]) {
    await page.goto("/?date=2026-09-14" + query);
    await expect(date).toHaveValue("2026-09-14");
    await expect(slider).toHaveValue("95");
  }
  await page.goto("/?date=2026-09-31&start=2026-10-25T00:15:00Z");
  await expect(date).toHaveValue("2026-10-25");
  await expect(slider).toHaveValue("55");
});

test("a failed linked date stays selected and retry restores the intended quarter", async ({
  page,
}) => {
  await page.goto("/?date=2026-09-14&start=2026-09-14T10:00:00Z");
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await expect(slider).toHaveValue("48");
  const linkedUrl = page.url();
  await page.getByLabel("Dzień danych").fill("2026-10-25");
  await expect(slider).toHaveAttribute("max", "99");

  await page.route("**/api/v1/day?date=2026-09-14", (route) => route.fulfill({ status: 503 }), {
    times: 1,
  });
  await page.goBack();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
  await expect(page).toHaveURL(linkedUrl);
  await expect(page.locator(".stats-grid")).toHaveCount(0);
  await page.getByRole("button", { name: "Spróbuj ponownie" }).click();
  await expect(slider).toHaveValue("48");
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
