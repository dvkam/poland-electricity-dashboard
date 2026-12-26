import { expect, test } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { fixtureDay } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-25T12:00:00Z") });
  await page.route("**/api/v1/day?*", (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? "2026-10-25";
    return route.fulfill({ json: fixtureDay(date) });
  });
});
test("Polish text uses locally served DM Sans and Manrope", async ({ page }) => {
  const fonts: string[] = [];
  page.on("request", (request) => {
    if (["font", "stylesheet"].includes(request.resourceType())) fonts.push(request.url());
  });
  await page.goto("/");
  await expect(page.locator(".stats-grid")).toBeVisible();
  const result = await page.evaluate(async () => {
    const families = [document.body, document.querySelector("h1")!].map((element) =>
      getComputedStyle(element).fontFamily.split(",")[0]!.replaceAll(/["']/g, ""),
    );
    const loaded = await Promise.all(
      families.map(async (family) => {
        const faces = await document.fonts.load('650 16px "' + family + '"', "Prąd Polski");
        return faces.length > 0 && faces.every((face) => face.status === "loaded");
      }),
    );
    return { families, loaded };
  });
  expect(result).toEqual({
    families: ["DM Sans", "Manrope"],
    loaded: [true, true],
  });
  expect(fonts.some((url) => new URL(url).pathname.endsWith(".woff2"))).toBe(true);
  for (const url of fonts) expect(new URL(url).origin).toBe(new URL(page.url()).origin);
});

test("shared selection, tariffs, source dialog and CSV work on a 25-hour day", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Produkcja i zapotrzebowanie" })).toBeVisible();
  await expect(page.getByRole("slider", { name: "Wybierz kwadrans" })).toBeVisible();
  const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
  await slider.fill("52");
  await expect(page.locator(".snapshot-heading")).toContainText("12:00–12:15");
  await expect(page.locator(".interval-label")).toHaveText(
    "Średnia 15-minutowa · 12:00–12:15 (UTC+1)",
  );
  await page.getByRole("button", { name: "G11 · jedna strefa", exact: true }).click();
  await expect(page.locator(".tariff-explanation")).toContainText(
    "pranie w południe kosztuje tyle samo co wieczorem",
  );
  await page.getByRole("button", { name: "Dynamiczna", exact: true }).click();
  await expect(page.locator(".tariff-explanation")).toContainText("innego indeksu niż RCE");
  await page.getByRole("button", { name: "Dane i metodologia", exact: false }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("Ostatnie udane pobranie");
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
  await expect(page.getByRole("heading", { name: "Produkcja i zapotrzebowanie" })).toBeVisible();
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
  await expect(page.getByRole("alert")).toContainText("Nie udało się pobrać danych.");
  await expect(page.getByRole("button", { name: "Spróbuj ponownie" })).toBeVisible();
  await expect(page.locator(".stats-grid")).toHaveCount(0);
});

test("native date field accepts a typed year and restores an unfinished edit on blur", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Segment order and keyboard editing are browser-specific");
  await page.goto("/");
  const date = page.getByLabel("Dzień danych");
  await date.focus();
  await page.keyboard.type("09092025");
  await date.press("Enter");
  await expect(date).toHaveValue("2025-09-09");
  await expect(page.locator(".snapshot-date")).toHaveText("9 września 2025");
  await date.fill("");
  await date.blur();
  await expect(date).toHaveValue("2025-09-09");
  await expect(page).toHaveURL(/date=2025-09-09/);
  await page.goBack();
  await expect(date).toHaveValue("2026-10-25");
});

test("mixed digit and arrow date edits commit once on Enter", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Segment order and keyboard editing are browser-specific");
  await page.goto("/");
  const initial = page.url();
  const date = page.getByLabel("Dzień danych");
  await date.focus();
  await page.keyboard.type("09");
  await date.press("ArrowDown");
  await expect(date).toHaveValue("2026-09-24");
  await date.press("ArrowRight");
  await page.keyboard.type("2025");
  await expect(date).toHaveValue("2025-09-24");
  await expect(page).toHaveURL(initial);
  await expect(page.locator(".snapshot-date")).toHaveText("25 października 2026");
  await date.press("Enter");
  await expect(page).toHaveURL(/date=2025-09-24/);
  await expect(page.locator(".snapshot-date")).toHaveText("24 września 2025");
  await page.goBack();
  await expect(page).toHaveURL(initial);
  await expect(date).toHaveValue("2026-10-25");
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

test("today follows midnight while a selected historical day stays put", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-24T21:59:50Z"));
  await page.goto("/");
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-10-24");
  await page.clock.setFixedTime(new Date("2026-10-24T22:00:20Z"));
  await page.clock.runFor(30_000);
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-10-25");
  await expect(page.getByLabel("Dzień danych")).toHaveAttribute("max", "2026-10-25");
  await page.getByLabel("Dzień danych").fill("2026-10-24");
  await expect(page.getByRole("button", { name: "Następny dzień" })).toBeEnabled();
  await page.getByLabel("Dzień danych").fill("2026-09-14");
  await page.clock.setFixedTime(new Date("2026-10-25T23:01:00Z"));
  await page.clock.runFor(30_000);
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
  await expect(page.getByLabel("Dzień danych")).toHaveAttribute("max", "2026-10-26");
});

test("failed date changes never relabel the previous day's measurements", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".stats-grid")).toBeVisible();
  const summary = page.getByRole("link", { name: "Podsumowanie dnia" });
  await expect(summary).toHaveAttribute("href", "#stories-heading");
  const release = Promise.withResolvers<void>();
  let attempts = 0;
  await page.route("**/api/v1/day?date=2026-09-14", async (route) => {
    if (++attempts === 1) {
      await release.promise;
      await route.fulfill({ status: 503 });
    } else {
      await route.fulfill({ json: fixtureDay("2026-09-14") });
    }
  });
  await page.getByLabel("Dzień danych").fill("2026-09-14");
  await expect(
    page.getByRole("heading", { name: "Pobieranie danych za 14 września 2026" }),
  ).toBeVisible();
  await expect(summary).toHaveCount(0);
  release.resolve();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator(".stats-grid")).toHaveCount(0);
  await expect(summary).toHaveCount(0);
  expect(
    await page.evaluate(() => window.dashboard.dispatch({ type: "navigate", to: "stories" })),
  ).toMatchObject({ ok: false });
  await page.getByRole("link", { name: "Przejdź do treści" }).press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await page.getByRole("button", { name: "Spróbuj ponownie" }).press("Enter");
  await expect(page.getByLabel("Dzień danych")).toHaveValue("2026-09-14");
  await expect(summary).toBeVisible();
  await expect(page.locator(".refresh-button")).toBeFocused();
  await summary.press("Enter");
  await expect(page.getByRole("heading", { name: "Podsumowanie dnia" })).toBeFocused();
  expect(attempts).toBe(2);
});

test("mobile design remains readable at narrow widths", async ({ page }) => {
  const day = fixtureDay();
  for (const point of day.points) point.rcePlnMwh = 1824.22;
  await page.route("**/api/v1/day?*", (route) => route.fulfill({ json: day }));
  await page.goto("/");
  await expect(page.locator(".stats-grid")).toBeVisible();
  for (const width of [320, 390, 601, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    await expect(page.locator(".snapshot-date")).toBeVisible();
    expect(
      await page
        .locator(".stat, .mix-row")
        .evaluateAll((items) =>
          items.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
        ),
    ).toEqual([]);
    const minimum = width <= 600 ? 44 : 24;
    expect(
      await page.locator("button, a, input, summary").evaluateAll(
        (items, size) =>
          items
            .filter((el) => {
              const { height, width } = el.getBoundingClientRect();
              return height > 0 && (width < size || height < size);
            })
            .map((el) => el.textContent),
        minimum,
      ),
    ).toEqual([]);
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

async function expectChartTicksInside(svg: Locator, yAxisUnit?: string) {
  await expect
    .poll(() =>
      svg.evaluate((element, unit) => {
        if (!(element instanceof SVGSVGElement)) return ["not an SVG"];
        const view = element.viewBox.baseVal;
        if (view.width !== Math.round(element.getBoundingClientRect().width)) {
          return ["waiting for the chart to resize"];
        }
        const labels = Array.from(element.querySelectorAll<SVGTextElement>(".axis-label"));
        const failures: string[] = [];
        const hours: DOMRect[] = [];
        let unitBox: DOMRect | undefined;
        let topTick: DOMRect | undefined;
        for (const label of labels) {
          const box = label.getBBox();
          const text = label.textContent?.trim() ?? "";
          if (
            box.x < 0 ||
            box.y < 0 ||
            box.x + box.width > view.width ||
            box.y + box.height > view.height
          ) {
            failures.push(`${label.textContent} outside SVG`);
          }
          if (/^\d\d:\d\d$/.test(text)) hours.push(box);
          if (text === unit) unitBox = box;
          if (/^\d+$/.test(text) && (!topTick || box.y < topTick.y)) topTick = box;
        }
        if (unit) {
          if (!unitBox || !topTick) failures.push("missing y-axis unit or tick");
          else if (unitBox.y + unitBox.height >= topTick.y)
            failures.push("y-axis unit and top tick overlap or touch");
        }
        if (hours.length < 5) failures.push("missing time ticks");
        for (const [index, box] of hours.entries()) {
          const prev = hours[index - 1];
          if (prev && prev.x + prev.width > box.x) failures.push("overlapping time ticks");
        }
        return failures;
      }, yAxisUnit),
    )
    .toEqual([]);
}

test("25 GW axes show exact quarter ticks even at phone width", async ({ page }) => {
  const day = fixtureDay();
  day.points[0]!.demandMw = 21500;
  await page.route("**/api/v1/day?*", (route) => route.fulfill({ json: day }));
  await page.goto("/");
  const chart = page.locator(".chart-container svg");
  await expect(chart.locator("g > .axis-label")).toHaveText(["0", "6,25", "12,5", "18,75", "25"]);
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expectChartTicksInside(chart, "GW");
    await expectChartTicksInside(page.locator(".price-chart"));
  }
});

for (const width of [320, 390]) {
  test.describe(`touch UX at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true, reducedMotion: "reduce" });

    test("both SVGs keep ticks in bounds and tap the exact quarter", async ({ page }) => {
      await page.goto("/");
      const price = page.locator(".price-chart");
      const timeline = page.locator(".chart-container svg");
      const priceSlider = page.getByRole("slider", { name: "Kwadrans na wykresie RCE" });
      const timelineSlider = page.getByRole("slider", { name: "Wybierz kwadrans", exact: true });
      await expect(priceSlider).toHaveAttribute("max", "99");
      await expect(price).toHaveCSS("touch-action", "manipulation");
      await expect(timeline).toHaveCSS("touch-action", "manipulation");
      await expectChartTicksInside(price);
      await expectChartTicksInside(timeline, "GW");
      const bars = price.locator(":scope > rect");
      await expect(bars).toHaveCount(100);
      await bars.first().tap({ force: true });
      await expect(timelineSlider).toHaveValue("0");
      await bars.last().tap({ force: true });
      await expect(timelineSlider).toHaveValue("99");
      await expect(timelineSlider).toHaveAttribute("aria-valuetext", "23:45–00:00 (UTC+1)");
      await bars.nth(10).tap({ force: true });
      await expect(priceSlider).toHaveValue("10");
      await expect(timelineSlider).toHaveValue("10");
      await expect(page.locator(".price-selected")).toContainText("-42,00");
      await expect(page.locator(".price-selected")).toContainText("02:30–02:45 (UTC+2)");
      await timeline.locator(".quarter-target").first().tap();
      await expect(priceSlider).toHaveValue("0");
      await timeline.locator(".quarter-target").last().tap();
      await expect(priceSlider).toHaveValue("99");
      await expect(page.locator(".snapshot-heading")).toContainText("23:45–00:00 (UTC+1)");
    });
  });
}

test("desktop hover does not commit; click and both keyboards share selection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  const price = page.locator(".price-chart");
  const timeline = page.locator(".chart-container svg");
  const priceSlider = page.getByRole("slider", { name: "Kwadrans na wykresie RCE" });
  const timelineSlider = page.getByRole("slider", { name: "Wybierz kwadrans", exact: true });
  await expect(timelineSlider).toHaveValue("55");
  await expectChartTicksInside(timeline, "GW");
  await price.locator(".quarter-target").nth(13).hover();
  await timeline.locator(".quarter-target").first().hover();
  await expect(timelineSlider).toHaveValue("55");
  await price.locator(".quarter-target").nth(13).click();
  await expect(timelineSlider).toHaveAttribute("aria-valuetext", "02:15–02:30 (UTC+1)");
  await timeline.locator(".quarter-target").nth(9).click();
  await expect(priceSlider).toHaveAttribute("aria-valuetext", "02:15–02:30 (UTC+2)");
  await priceSlider.press("ArrowRight");
  await expect(timelineSlider).toHaveValue("10");
  await timelineSlider.press("ArrowRight");
  await expect(priceSlider).toHaveValue("11");
  await page.getByRole("button", { name: "Zapotrzebowanie", exact: true }).click();
  await expect(page.locator(".chart-legend")).toHaveText("Zapotrzebowanie");
  await expect(page.locator(".chart-legend .solid")).toBeVisible();
  await expect(timeline.locator("path[stroke-dasharray]")).toHaveCount(0);
});

for (const feed of ["price", "flow", "empty", "forecast"] as const) {
  test(`partial data: ${feed} starts at a usable published interval when available`, async ({
    page,
  }) => {
    const date = feed === "forecast" ? "2026-10-25" : "2026-10-24";
    const day = fixtureDay(date);
    day.points.forEach((point, index) => {
      Object.assign(point, {
        generation: Object.fromEntries(Object.keys(point.generation).map((key) => [key, null])),
        generationMw: null,
        demandMw: null,
        renewablePercent: null,
        pumpingMw: null,
        generationStart: null,
        generationEnd: null,
        netImportMw: feed === "flow" && index === 25 ? 0 : null,
        rcePlnMwh: feed === "price" && index === 22 ? -17 : null,
        guidance: feed === "forecast" && index === 56 ? 2 : null,
      });
    });
    await page.route(`**/api/v1/day?date=${date}`, (route) => route.fulfill({ json: day }));
    await page.goto("/");
    await page.getByLabel("Dzień danych").fill(date);
    const slider = page.getByRole("slider", { name: "Wybierz kwadrans", exact: true });
    const start = { price: "22", flow: "25", empty: "0", forecast: "56" }[feed];
    await expect(slider).toHaveValue(start);
    await expect(page.locator(".status-strip")).toContainText(
      "Brak zakończonych pomiarów produkcji i zapotrzebowania",
    );
    if (feed === "empty") {
      await expect(page.getByRole("button", { name: "Ostatni pomiar" })).toBeDisabled();
    } else {
      const reset = page.locator(".snapshot-heading button");
      await expect(reset).toBeEnabled();
      await expect(reset).not.toHaveText("Ostatni pomiar");
      await slider.fill("4");
      await reset.click();
      await expect(slider).toHaveValue(start);
      await slider.fill("4");
      expect(
        await page.evaluate(() => window.dashboard.dispatch({ type: "interval.latest" })),
      ).toEqual({ ok: true });
      await expect(slider).toHaveValue(start);
    }
    if (feed === "price") await expect(page.locator(".price-selected")).toContainText("-17,00");
    if (feed === "flow")
      await expect(page.locator(".flow-summary")).toContainText("wymiana zbilansowana");
    if (feed === "forecast") {
      await expect(page.locator(".status-strip")).toContainText("Prognoza Kompasu PSE");
    }
  });
}

test("mobile secondary text and chart ticks contrast with their panels; evidence returns focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const trigger = page.locator(".stat").first();
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog");
  const card = dialog.locator(".source-card");
  await expect(card).toBeFocused();
  const ratios = await page
    .locator(
      ".currency-icon, .stat-detail, .chart-footnote, .axis-label, .data-bar small, .source-card p, .source-card dt, .source-card dd, .source-endpoint",
    )
    .evaluateAll((labels) => {
      function luminance(color: string) {
        const rgb =
          color
            .match(/[\d.]+/g)
            ?.slice(0, 3)
            .map(Number) ?? [];
        const linear = rgb.map((item) => {
          const c = item / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
      }
      return labels.map((label) => {
        const styles = getComputedStyle(label);
        let parent: Element | null = label;
        let background = "rgb(255, 255, 255)";
        while (parent) {
          const bg = getComputedStyle(parent).backgroundColor;
          if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
            background = bg;
            break;
          }
          parent = parent.parentElement;
        }
        const a = luminance(label instanceof SVGElement ? styles.fill : styles.color);
        const b = luminance(background);
        return {
          text: label.textContent,
          ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        };
      });
    });
  expect(ratios.length).toBeGreaterThan(20);
  expect(ratios.filter(({ ratio }) => !(ratio >= 4.5))).toEqual([]);
  await page.keyboard.press("Tab");
  const source = card.getByRole("link", { name: "Otwórz źródło: Test source" });
  await expect(source).toBeFocused();
  const sourceBox = await source.boundingBox();
  expect(sourceBox?.width).toBeGreaterThanOrEqual(44);
  expect(sourceBox?.height).toBeGreaterThanOrEqual(44);
  const endpointBox = await card.getByRole("link", { name: "Otwórz dane źródłowe" }).boundingBox();
  expect(endpointBox?.height).toBeGreaterThanOrEqual(44);
  expect(endpointBox!.y - (sourceBox!.y + sourceBox!.height)).toBeGreaterThanOrEqual(8);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  for (const target of [
    page.getByRole("link", { name: /strona główna/ }),
    page.getByRole("button", { name: "Odśwież", exact: true }),
    page.locator("#timeline-slider"),
    page.locator("#price-slider"),
  ]) {
    expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
});

test.describe("phone reading journey", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });

  test("recovers a partial publication and revisits the repeated hour before exporting", async ({
    page,
  }) => {
    const day = fixtureDay();
    day.sources.push({ ...day.sources[0]!, id: "prices", name: "PSE RCE" });
    for (const [index, point] of day.points.entries()) {
      point.rcePlnMwh = index === 10 || index === 14 ? -42 : null;
    }
    let offline = true;
    await page.route("**/api/v1/day?date=2026-10-25", (route) =>
      offline ? route.fulfill({ status: 503 }) : route.fulfill({ json: day }),
    );
    await page.goto("/");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.locator('a[href="#stories-heading"]')).toHaveCount(0);
    offline = false;
    await page.getByRole("button", { name: "Spróbuj ponownie" }).tap();
    const slider = page.locator("#price-slider");
    await expect(slider).toHaveValue("55");
    await page.getByRole("button", { name: "Poprzedni dzień" }).tap();
    await expect(slider).toHaveAttribute("max", "95");
    await page.getByRole("button", { name: "Następny dzień" }).tap();
    await page.getByText("Przedziały z minimum (2)").tap();
    await page.getByRole("button", { name: "02:30–02:45 (UTC+2)" }).tap();
    await expect(slider).toHaveValue("10");
    await page.locator(".price-chart .quarter-target").nth(14).tap();
    await expect(slider).toHaveAttribute("aria-valuetext", "02:30–02:45 (UTC+1)");
    const trigger = page.getByRole("button", { name: "Źródło i definicja RCE" });
    await trigger.tap();
    await expect(page.locator('[data-source="prices"]')).toBeFocused();
    await page.getByRole("button", { name: "Zamknij panel źródeł" }).tap();
    await expect(trigger).toBeFocused();
    await page.goBack();
    await expect(slider).toHaveValue("10");
    await page.goForward();
    await expect(slider).toHaveValue("14");
    await page.getByRole("button", { name: "Ostatni pomiar" }).tap();
    await expect(slider).toHaveValue("55");
    await page.getByRole("button", { name: "Dynamiczna" }).tap();
    await expect(page.locator(".tariff-explanation")).toContainText("innego indeksu niż RCE");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Pobierz CSV" }).tap();
    expect((await download).suggestedFilename()).toBe("prad-polski-2026-10-25.csv");
  });
});
