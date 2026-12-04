import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fixtureDay } from "./.audit-fixture";

const date = "2026-10-25";
const earlier = "2026-10-25T00:00:00.000Z";
const later = "2026-10-25T01:00:00.000Z";
const base = process.env["AUDIT_BASE"] ?? "/";
const readLink = (start = later, day = date) =>
  base + "?" + new URLSearchParams({ date: day, start }).toString();
const slider = (page: Page) => page.getByRole("slider", { name: "Wybierz kwadrans" });
const share = (page: Page) => page.getByRole("link", { name: "Udostępnij odczyt", exact: true });

async function fixtures(page: Page, options: { hourly?: boolean; failFirst?: boolean } = {}) {
  await page.clock.setFixedTime(new Date("2026-10-25T12:00:00Z"));
  let attempts = 0;
  await page.route("**/api/v1/day?*", (route) => {
    const requested = new URL(route.request().url()).searchParams.get("date");
    if (options.failFirst && requested === "2026-09-14" && ++attempts === 1)
      return route.fulfill({ status: 503 });
    const day = fixtureDay(requested ?? date);
    if (options.hourly) {
      for (const [index, point] of day.points.entries()) {
        const hour = index - (index % 4);
        point.generationStart = day.points[hour]!.start;
        point.generationEnd = day.points[hour + 3]!.end;
      }
      day.points[13]!.rcePlnMwh = -321.5;
      day.points[13]!.netImportMw = -2000;
    }
    return route.fulfill({ json: day });
  });
}

async function offset(page: Page, expected: string) {
  await expect(page.locator(".snapshot-heading")).toContainText(expected);
}

function queryStart(href: string) {
  return Date.parse(new URL(href, "http://127.0.0.1:4173").searchParams.get("start") ?? "");
}

test("P1 incoming link selects the first autumn 02:00", async ({ page }) => {
  await fixtures(page);
  await page.goto(readLink(earlier));
  await expect(slider(page)).toHaveValue("8");
  await offset(page, "02:00–02:15 (UTC+2)");
});

test("P2 incoming link selects the second autumn 02:00", async ({ page }) => {
  await fixtures(page);
  await page.goto(readLink());
  await expect(slider(page)).toHaveValue("12");
  await offset(page, "02:00–02:15 (UTC+1)");
});

test("P3 an outgoing share link works in a fresh context", async ({ page, browser }) => {
  await fixtures(page);
  await page.goto(base);
  await slider(page).fill("12");
  await offset(page, "02:00–02:15 (UTC+1)");
  const href = await share(page).getAttribute("href");
  if (!href) throw new Error("Missing share href");
  const url = new URL(href, page.url());
  expect(url.origin).toBe(new URL(page.url()).origin);
  expect(url.searchParams.get("date")).toBe(date);
  expect(queryStart(url.href)).toBe(Date.parse(later));
  const context = await browser.newContext();
  try {
    const reader = await context.newPage();
    await fixtures(reader);
    await reader.goto(url.href);
    await expect(slider(reader)).toHaveValue("12");
    await offset(reader, "02:00–02:15 (UTC+1)");
  } finally {
    await context.close();
  }
});

test("P4 browser history restores exact quarters without duplicate selections", async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(readLink(earlier));
  await expect(slider(page)).toHaveValue("8");
  const initialLength = await page.evaluate(() => history.length);
  await slider(page).fill("12");
  await expect.poll(() => queryStart(page.url())).toBe(Date.parse(later));
  await slider(page).fill("12");
  expect(await page.evaluate(() => history.length)).toBe(initialLength + 1);
  await page.goBack();
  await expect(slider(page)).toHaveValue("8");
  await page.goForward();
  await expect(slider(page)).toHaveValue("12");
  const datePicker = page.getByLabel("Dzień danych");
  await datePicker.fill("2026-09-14");
  await expect(datePicker).toHaveValue("2026-09-14");
  await expect(slider(page)).toHaveAttribute("max", "95");
  await page.goBack();
  await expect(datePicker).toHaveValue(date);
  await expect(slider(page)).toHaveValue("12");
  await page.goForward();
  await expect(datePicker).toHaveValue("2026-09-14");
  await expect(slider(page)).toHaveAttribute("max", "95");
});

test("P5 invalid or missing link fields only fall back as needed", async ({ page }) => {
  await fixtures(page);
  const historical = "2026-09-14";
  for (const url of [
    readLink("not-a-time", historical),
    readLink(later, historical),
    base + "?date=" + historical,
  ]) {
    await page.goto(url);
    await expect(page.getByLabel("Dzień danych")).toHaveValue(historical);
    await expect(slider(page)).toHaveValue("95");
  }
  await page.goto(readLink(later, "2026-09-31"));
  await expect(page.getByLabel("Dzień danych")).toHaveValue(date);
  await expect(slider(page)).toHaveValue("55");
});

test("P6 failure and retry keep the requested time", async ({ page }) => {
  await fixtures(page, { failFirst: true });
  const start = "2026-09-14T10:00:00.000Z";
  await page.goto(readLink(start, "2026-09-14"));
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator(".stats-grid")).toHaveCount(0);
  expect(queryStart(page.url())).toBe(Date.parse(start));
  await page.getByRole("button", { name: "Spróbuj ponownie" }).click();
  await expect(slider(page)).toHaveValue("48");
  await offset(page, "12:00–12:15 (UTC+2)");
});

test("P7 linked quarter preserves original hourly bounds and selected surfaces", async ({
  page,
}) => {
  await fixtures(page, { hourly: true });
  await page.goto(readLink("2026-10-25T01:15:00.000Z"));
  await expect(slider(page)).toHaveValue("13");
  await expect(page.locator(".interval-label")).toContainText("Średnia godzinowa");
  await expect(page.locator(".interval-label")).toContainText("02:00–03:00 (UTC+1)");
  await expect(page.locator(".stats-grid")).toContainText("321,50");
  await expect(page.locator(".price-selected")).toContainText("321,50");
  await expect(page.locator(".flow-summary")).toContainText("eksport netto");
  await page.locator(".border-readings summary").click();
  await expect(page.locator("caption")).toContainText("02:15–02:30 (UTC+1)");
  await page.getByRole("button", { name: "Źródło i definicja RCE" }).click();
  await expect(page.getByRole("dialog")).toContainText("02:15–02:30 (UTC+1)");
});

test("P8 deployed subpath survives following the link", async ({ page }) => {
  await fixtures(page);
  await page.goto(readLink(earlier));
  await expect(slider(page)).toHaveValue("8");
  const stylesheet = await page.locator('link[rel="stylesheet"]').getAttribute("href");
  if (!stylesheet) throw new Error("Missing production stylesheet");
  const asset = new URL(stylesheet, page.url());
  expect(asset.pathname.startsWith(base)).toBe(true);
  const response = await page.request.get(asset.href);
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toContain("text/css");
  const href = await share(page).getAttribute("href");
  if (!href) throw new Error("Missing share href");
  expect(new URL(href, page.url()).pathname).toBe(base);
  await page.goto(href.startsWith("http") ? href : new URL(href, page.url()).href);
  await expect(slider(page)).toHaveValue("8");
});
