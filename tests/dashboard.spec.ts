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

for (const path of ["/", "/energia/polska/"]) {
  test(`a shared quarter reopens at ${path} in a fresh browser context`, async ({
    browser,
    page,
  }) => {
    await page.goto(path + "?view=grid");
    await page.getByRole("slider", { name: "Wybierz kwadrans" }).fill("13");
    const href = await page.getByRole("link", { name: "Udostępnij odczyt" }).getAttribute("href");
    if (!href) throw new Error("Missing share link");
    const url = new URL(href);
    expect(url.pathname).toBe(path);
    expect(url.searchParams.get("date")).toBe("2026-10-25");
    expect(url.searchParams.get("start")).toBe("2026-10-25T01:15:00.000Z");
    expect(url.searchParams.get("view")).toBe("grid");
    await expect(page).toHaveURL(href);

    const context = await browser.newContext();
    try {
      const fresh = await context.newPage();
      await fresh.clock.setFixedTime(new Date("2026-10-25T12:00:00Z"));
      await fresh.route("**/api/v1/day?*", (route) => {
        const day = fixtureDay();
        day.points = day.points.map((point, index) => {
          if (index !== 13) return point;
          return {
            ...point,
            generationStart: "2026-10-25T01:00:00Z",
            generationEnd: "2026-10-25T02:00:00Z",
            netImportMw: -5000,
            guidance: 2,
          };
        });
        return route.fulfill({ json: day });
      });
      await fresh.goto(href);
      await expect(fresh.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveValue("13");
      await expect(fresh.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+1)");
      await expect(fresh.locator(".interval-label")).toHaveText(
        "Średnia godzinowa · 02:00–03:00 (UTC+1)",
      );
      await expect(fresh.locator(".mix-panel")).toContainText("Średnia godzinowa · 02:00–03:00");
      await expect(fresh.locator(".stat").first()).toContainText("Średnia godzinowa · 02:00–03:00");
      await expect(fresh.locator(".status-strip")).toContainText("Średnia godzinowa · 02:00–03:00");
      await expect(fresh.locator(".price-selected")).toContainText("213,00");
      await expect(fresh.locator(".flow-summary")).toContainText("eksport netto");
      await expect(fresh.locator(".guidance")).toContainText("Zalecane oszczędzanie");
      await fresh.getByRole("button", { name: "Dane i metodologia" }).click();
      await expect(fresh.getByRole("dialog")).toContainText("UTC: 2026-10-25T01:15:00.000Z");
    } finally {
      await context.close();
    }
  });
}

test("Back and Forward restore both repeated quarters and date changes", async ({ page }) => {
  const initial = "/?date=2026-10-25&start=2026-10-25T00:15:00Z";
  await page.goto("/");
  const entries = (await page.evaluate(() => history.length)) + 1;
  await page.goto(initial);
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await expect(slider).toHaveValue("9");
  expect(await page.evaluate(() => history.length)).toBe(entries);
  await slider.fill("13");
  await expect(page.locator(".snapshot-heading")).toContainText("02:15–02:30 (UTC+1)");
  await page.getByLabel("Dzień danych").fill("2026-09-14");
  await expect(slider).toHaveValue("95");
  await page.getByRole("button", { name: "Ostatni pomiar", exact: true }).click();
  expect(await page.evaluate(() => history.length)).toBe(entries + 2);
  await page.goBack();
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-10-25");
  await expect(slider).toHaveValue("13");
  await page.goBack();
  await expect(page).toHaveURL(initial);
  await expect(slider).toHaveValue("9");
  await page.goForward();
  await expect(slider).toHaveValue("13");
  await page.goForward();
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
  await expect(slider).toHaveValue("95");
});

test("both charts update the shared quarter on click, not hover", async ({ page }) => {
  await page.goto("/");
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await expect(slider).toHaveValue("55");
  const timeline = page.getByRole("img", { name: /^Wykres produkcji/ });
  await timeline.hover({ position: { x: 70, y: 70 } });
  await expect(slider).toHaveValue("55");
  await expect(page).toHaveURL("/");
  await timeline.click({ position: { x: 70, y: 70 } });
  const timelineUrl = page.url();
  expect(new URL(timelineUrl).searchParams.get("start")).toBeTruthy();
  await expect(slider).not.toHaveValue("55");

  const price = page.getByRole("img", { name: /^Rynkowa Cena Energii/ });
  await price.hover();
  await expect(page).toHaveURL(timelineUrl);
  await price.click();
  await expect(page).not.toHaveURL(timelineUrl);
  const href = await page.getByRole("link", { name: "Udostępnij odczyt" }).getAttribute("href");
  expect(href).toBe(page.url());
});

test("invalid link parameters fall back without rewriting the incoming URL", async ({ page }) => {
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  for (const search of [
    "?date=2026-09-14",
    "?date=2026-09-14&start=invalid",
    "?date=2026-09-14&start=2026-09-14T22:00:00Z",
    "?date=2026-09-14&start=2026-09-14T12:01:00Z",
  ]) {
    await page.goto("/" + search);
    await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
    await expect(slider).toHaveValue("95");
    await expect(page).toHaveURL("/" + search);
  }
  await page.goto("/?date=2026-09-31&start=2026-10-25T01:15:00Z");
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-10-25");
  await expect(slider).toHaveValue("55");
});

test("a failed linked day retains its quarter for retry without showing the old day", async ({
  page,
}) => {
  await page.goto("/?date=2026-09-14&start=2026-09-14T10:15:00Z");
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await expect(slider).toHaveValue("49");
  await page.getByLabel("Dzień danych").fill("2026-10-25");
  await expect(slider).toHaveValue("55");
  await page.route("**/api/v1/day?date=2026-09-14", (route) => route.fulfill({ status: 503 }), {
    times: 1,
  });
  await page.goBack();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
  await expect(page).toHaveURL("/?date=2026-09-14&start=2026-09-14T10:15:00Z");
  await expect(page.locator(".stats-grid")).toHaveCount(0);
  await page.getByRole("button", { name: "Spróbuj ponownie" }).click();
  await expect(slider).toHaveValue("49");
  await expect(page.locator(".snapshot-heading")).toContainText("12:15–12:30 (UTC+2)");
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
