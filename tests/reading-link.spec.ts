import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fixtureDay } from "./fixtures";

async function mockApi(page: Page, transform?: (date: string) => ReturnType<typeof fixtureDay>) {
  await page.clock.install({ time: new Date("2026-10-25T12:00:00Z") });
  await page.route("**/api/v1/day?*", (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? "2026-10-25";
    return route.fulfill({ json: transform ? transform(date) : fixtureDay(date) });
  });
}

test("share link opens the same selected quarter in a fresh browser across repeated autumn hours", async ({
  browser,
  page,
}) => {
  await mockApi(page, (date) => {
    const day = fixtureDay(date);
    if (date === "2026-10-25") {
      day.points[9]!.demandMw = 17_100;
      day.points[9]!.rcePlnMwh = 111.25;
      day.points[9]!.netImportMw = 1_230;
      day.points[13]!.demandMw = 18_400;
      day.points[13]!.rcePlnMwh = 222.5;
      day.points[13]!.netImportMw = -940;
    }
    return day;
  });

  await page.goto("/");
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  const shareLink = page.getByRole("link", { name: "Udostępnij odczyt", exact: true });

  for (const scenario of [
    {
      index: "9",
      start: "2026-10-25T00:15:00Z",
      interval: "02:15–02:30 (UTC+2)",
      demand: "17,10",
      price: "111,25",
      flow: "1,23",
      direction: "import netto",
    },
    {
      index: "13",
      start: "2026-10-25T01:15:00Z",
      interval: "02:15–02:30 (UTC+1)",
      demand: "18,40",
      price: "222,50",
      flow: "0,94",
      direction: "eksport netto",
    },
  ]) {
    await slider.fill(scenario.index);
    await expect(shareLink).toBeVisible();
    const href = await shareLink.getAttribute("href");
    expect(href).toBe(`/?date=2026-10-25&start=${encodeURIComponent(scenario.start)}`);

    const freshContext = await browser.newContext();
    const freshPage = await freshContext.newPage();
    try {
      await mockApi(freshPage, (date) => {
        const day = fixtureDay(date);
        if (date === "2026-10-25") {
          day.points[9]!.demandMw = 17_100;
          day.points[9]!.rcePlnMwh = 111.25;
          day.points[9]!.netImportMw = 1_230;
          day.points[13]!.demandMw = 18_400;
          day.points[13]!.rcePlnMwh = 222.5;
          day.points[13]!.netImportMw = -940;
        }
        return day;
      });
      await freshPage.goto(href!);
      await expect(freshPage.locator(".snapshot-heading")).toContainText(scenario.interval);
      await expect(freshPage.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue(
        scenario.index,
      );
      await expect(freshPage.locator(".interval-label")).toContainText(scenario.interval);
      await expect(freshPage.locator(".stat").first()).toContainText(scenario.demand);
      await expect(freshPage.locator(".price-selected")).toContainText(scenario.price);
      await expect(freshPage.locator(".flow-summary")).toContainText(scenario.flow);
      await expect(freshPage.locator(".flow-summary")).toContainText(scenario.direction);
      await expect(freshPage.locator(".mix-panel")).toContainText(scenario.interval);
      await freshPage.getByRole("button", { name: "Dane i metodologia", exact: false }).click();
      await expect(freshPage.getByRole("dialog")).toContainText(scenario.interval);
    } finally {
      await freshContext.close();
    }
  }
});

test("incoming reading link preserves hourly generation source boundaries", async ({ page }) => {
  await mockApi(page, (date) => {
    const day = fixtureDay(date);
    day.points = day.points.map((point, index) => {
      const first = day.points[Math.floor(index / 4) * 4];
      const last = day.points[Math.floor(index / 4) * 4 + 3];
      return { ...point, generationStart: first?.start ?? null, generationEnd: last?.end ?? null };
    });
    return day;
  });

  await page.goto("/?date=2026-10-25&start=2026-10-25T11:15:00Z");
  await expect(page.locator(".snapshot-heading")).toContainText("12:15–12:30 (UTC+1)");
  await expect(page.locator(".interval-label")).toHaveText(
    "Średnia godzinowa · 12:00–13:00 (UTC+1)",
  );
  await expect(page.locator(".mix-panel")).toContainText("Średnia godzinowa · 12:00–13:00");
  await expect(page.locator(".stat").first()).toContainText("Średnia godzinowa · 12:00–13:00");
});

test("URL tracks explicit selections, Back/Forward restores them, and duplicate/initial states add no history", async ({
  page,
}) => {
  await mockApi(page);
  await page.goto("/");
  await expect(page.locator(".stats-grid")).toBeVisible();
  const initialLength = await page.evaluate(() => window.history.length);

  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  const initialValue = await slider.inputValue();

  // Re-selecting the same initial quarter does not add history
  await slider.fill(initialValue);
  expect(await page.evaluate(() => window.history.length)).toBe(initialLength);

  // Explicit quarter selection pushes URL
  await slider.fill("9");
  await expect(page).toHaveURL(/\/\?date=2026-10-25&start=2026-10-25T00%3A15%3A00Z$/);
  expect(await page.evaluate(() => window.history.length)).toBe(initialLength + 1);

  // Selecting the same quarter again adds no history entry
  await slider.fill("9");
  expect(await page.evaluate(() => window.history.length)).toBe(initialLength + 1);

  // Select second repeated hour
  await slider.fill("13");
  await expect(page).toHaveURL(/\/\?date=2026-10-25&start=2026-10-25T01%3A15%3A00Z$/);
  expect(await page.evaluate(() => window.history.length)).toBe(initialLength + 2);

  // Switch date and select a quarter there
  await page.getByLabel("Dzień danych").fill("2026-09-14");
  await expect(page).toHaveURL(/\/\?date=2026-09-14$/);
  await expect(slider).toHaveAttribute("max", "95");
  await slider.fill("48");
  await expect(page).toHaveURL(/\/\?date=2026-09-14&start=2026-09-14T10%3A00%3A00Z$/);
  await expect(page.locator(".snapshot-heading")).toContainText("12:00–12:15 (UTC+2)");

  // Browser Back restores previous selections in order
  await page.goBack();
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
  await expect(slider).toHaveValue("95");

  await page.goBack();
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-10-25");
  await expect(page.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+1)");

  await page.goBack();
  await expect(page.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+2)");

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(slider).toHaveValue(initialValue);

  // Browser Forward restores selections again
  await page.goForward();
  await expect(page.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+2)");

  await page.goForward();
  await expect(page.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+1)");
});

test("invalid starts fall back to the day's default and invalid dates use initial-day behavior", async ({
  page,
}) => {
  await mockApi(page);

  for (const query of [
    "?date=2026-09-14",
    "?date=2026-09-14&start=not-a-timestamp",
    "?date=2026-09-14&start=2026-10-25T00:15:00Z",
  ]) {
    await page.goto("/" + query);
    await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
    await expect(page.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("95");
  }

  for (const query of [
    "?date=2026-02-30&start=2026-02-30T10:00:00Z",
    "?date=2099-01-01&start=2099-01-01T10:00:00Z",
    "?date=invalid",
  ]) {
    await page.goto("/" + query);
    await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-10-25");
    await expect(page.locator(".stats-grid")).toBeVisible();
  }
});

test("failed linked day keeps intended date and quarter for retry without showing old day measurements", async ({
  page,
}) => {
  let failHistory = true;
  await page.clock.install({ time: new Date("2026-10-25T12:00:00Z") });
  await page.route("**/api/v1/day?*", (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? "2026-10-25";
    if (date === "2026-09-14" && failHistory) {
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: '{"error":"unavailable"}',
      });
    }
    return route.fulfill({ json: fixtureDay(date) });
  });

  // Fresh open of failing linked day
  await page.goto("/?date=2026-09-14&start=2026-09-14T10:00:00Z");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator(".stats-grid")).toHaveCount(0);
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");

  failHistory = false;
  await page.getByRole("button", { name: "Spróbuj ponownie" }).click();
  await expect(page.locator(".snapshot-heading")).toContainText("12:00–12:15 (UTC+2)");
  await expect(page.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("48");

  // Navigating back to loaded day and forward to failing day never shows old day measurements
  await page.getByLabel("Dzień danych").fill("2026-10-25");
  await expect(page.locator(".stats-grid")).toBeVisible();
  failHistory = true;
  await page.goBack();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator(".stats-grid")).toHaveCount(0);
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");

  failHistory = false;
  await page.getByRole("button", { name: "Spróbuj ponownie" }).click();
  await expect(page.locator(".snapshot-heading")).toContainText("12:00–12:15 (UTC+2)");
  await expect(page.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("48");
});

test("share links and URL tracking work beneath a deployment prefix", async ({ browser, page }) => {
  await mockApi(page);
  await page.goto("/prad-polski/?date=2026-10-25&start=2026-10-25T00:15:00Z");
  await expect(page.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+2)");

  const shareLink = page.getByRole("link", { name: "Udostępnij odczyt", exact: true });
  await expect(shareLink).toHaveAttribute(
    "href",
    "/prad-polski/?date=2026-10-25&start=2026-10-25T00%3A15%3A00Z",
  );

  await page.getByRole("slider", { name: "Wybierz kwadrans" }).fill("13");
  await expect(page).toHaveURL(/\/prad-polski\/\?date=2026-10-25&start=2026-10-25T01%3A15%3A00Z$/);
  const href = await shareLink.getAttribute("href");
  expect(href).toBe("/prad-polski/?date=2026-10-25&start=2026-10-25T01%3A15%3A00Z");

  const freshContext = await browser.newContext();
  const freshPage = await freshContext.newPage();
  try {
    await mockApi(freshPage);
    await freshPage.goto(href!);
    await expect(freshPage.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+1)");
    await expect(freshPage.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("13");
  } finally {
    await freshContext.close();
  }
});
