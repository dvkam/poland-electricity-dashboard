import { expect as playwrightExpect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import type { Command } from "../src/commands";
import { fixtureDay } from "./fixtures";

const expect = playwrightExpect.configure({ timeout: 10_000 });
test.describe.configure({ timeout: 30_000 });

async function drive(page: Page, command: Command) {
  expect(await page.evaluate((action) => window.dashboard.dispatch(action), command)).toEqual({
    ok: true,
  });
}

async function state(page: Page) {
  return page.evaluate(() => window.dashboard.getState());
}

function timelineSlider(page: Page) {
  return page.getByRole("slider", { name: "Wybierz kwadrans", exact: true });
}

function byCommand(page: Page, type: Command["type"]) {
  return page.locator(`[data-command="${type}"]`);
}

test.beforeEach(async ({ page, context }) => {
  await page.clock.setFixedTime(new Date("2026-10-25T18:00:00Z"));
  await context.route(/https:\/\/(www\.energetycznykompas\.pl|example\.com)\//, (route) =>
    route.fulfill({ body: "External destination fixture" }),
  );
  // Native new tabs need the same day fixture as the original page.
  await context.route("**/api/v1/day?*", (route) => {
    const date = new URL(route.request().url()).searchParams.get("date")!;
    const day = fixtureDay(date);
    day.points[11]!.rcePlnMwh = day.points[10]!.rcePlnMwh;
    for (const id of ["flows", "prices", "guidance"] as const) {
      day.sources.push({ ...day.sources[0]!, id, name: id });
    }
    return route.fulfill({ json: day });
  });
  await page.goto("/");
  await expect(timelineSlider(page)).toBeVisible();
});

test("date controls, refresh, and retry use the same loading path", async ({ page }) => {
  const date = page.getByLabel("Dzień danych");
  const slider = timelineSlider(page);
  for (const [action, value, max] of [
    [{ type: "date.set", date: "2026-03-29" }, "2026-03-29", "91"],
    [{ type: "date.today" }, "2026-10-25", "99"],
    [{ type: "date.previous" }, "2026-10-24", "95"],
    [{ type: "date.next" }, "2026-10-25", "99"],
  ] as const) {
    const initial = (await state(page)).date;
    await drive(page, action);
    await expect(date).toHaveValue(value);
    await expect(slider).toHaveAttribute("max", max);
    await drive(page, { type: "date.set", date: initial });
    await expect(slider).toBeVisible();
    if (action.type === "date.set") await date.fill(value);
    else await byCommand(page, action.type).click();
    await expect(date).toHaveValue(value);
    await expect(slider).toHaveAttribute("max", max);
  }

  const request = () => page.waitForResponse("**/api/v1/day?*");
  for (const machine of [true, false]) {
    await page.route(
      "**/api/v1/day?*",
      (route) => route.fulfill({ status: 503, json: { error: "fixture unavailable" } }),
      { times: 1 },
    );
    const refresh = request();
    if (machine) await drive(page, { type: "day.refresh" });
    else await byCommand(page, "day.refresh").click();
    expect((await refresh).status()).toBe(503);
    await expect(page.getByRole("alert")).toContainText("Pokazujemy poprzednie dane z tego dnia.");
    await expect(slider).toBeVisible();
    const retry = request();
    if (machine) await drive(page, { type: "day.retry" });
    else await byCommand(page, "day.retry").click();
    expect((await retry).status()).toBe(200);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(byCommand(page, "day.refresh")).toBeEnabled();
  }
});

test("same-tick date commands advance from the pending date and respect its bounds", async ({
  page,
}) => {
  const date = page.getByLabel("Dzień danych");
  const previous = await page.evaluate(() => {
    const api = window.dashboard;
    return [api.dispatch({ type: "date.previous" }), api.dispatch({ type: "date.previous" })];
  });
  expect(previous).toEqual([{ ok: true }, { ok: true }]);
  await expect(date).toHaveValue("2026-10-23");

  const next = await page.evaluate(() => {
    const api = window.dashboard;
    return [
      api.dispatch({ type: "date.next" }),
      api.dispatch({ type: "date.next" }),
      api.dispatch({ type: "date.next" }),
    ];
  });
  expect(next).toEqual([
    { ok: true },
    { ok: true },
    { ok: false, error: "Date is outside the available range" },
  ]);
  await expect(date).toHaveValue("2026-10-25");
});

test("previous day uses the displayed date before the dashboard clock ticks at midnight", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-10-25T22:59:45Z"));
  await page.reload();
  const date = page.getByLabel("Dzień danych");
  await expect(date).toHaveValue("2026-10-25");
  await page.clock.setFixedTime(new Date("2026-10-25T23:00:01Z"));
  await expect(date).toHaveValue("2026-10-25");
  await drive(page, { type: "date.previous" });
  await expect(date).toHaveValue("2026-10-24");
});

test("keyboard, chart pointers and summary links share the selected quarter", async ({ page }) => {
  const slider = timelineSlider(page);
  const priceSlider = page.getByRole("slider", { name: "Kwadrans na wykresie RCE" });
  for (const control of [slider, priceSlider]) {
    await drive(page, { type: "interval.select", index: 51 });
    await control.press("ArrowRight");
    await expect(slider).toHaveValue("52");
    await expect(priceSlider).toHaveValue("52");
    expect((await state(page)).selectedInterval).toBe(52);
    const snapshot = await page.locator(".snapshot-heading").innerText();
    await drive(page, { type: "interval.select", index: 51 });
    await drive(page, { type: "interval.select", index: 52 });
    await expect(page.locator(".snapshot-heading")).toHaveText(snapshot, { useInnerText: true });
  }

  const charts = page.locator('svg[data-command="interval.select"]');
  await expect(charts).toHaveCount(2);
  for (const chart of await charts.all()) {
    const quarters = chart.locator('.quarter-target[data-command="interval.select"]');
    await expect(quarters).toHaveCount(100);
    const target = quarters.nth(13);
    await drive(page, { type: "interval.select", index: 47 });
    await target.hover();
    await expect(slider).toHaveValue("47");
    expect((await state(page)).selectedInterval).toBe(47);
    await target.click();
    await expect(slider).toHaveValue("13");
    expect((await state(page)).selectedInterval).toBe(13);
    await drive(page, { type: "interval.select", index: 47 });
    await drive(page, { type: "interval.select", index: 13 });
    await expect(slider).toHaveValue("13");
  }

  for (const [id, label, index, focus, target] of [
    ["solar", /Przedziały z maksimum/, 0, "timeline", slider],
    ["renewables", /Uwzględnione pomiary/, 0, "timeline", slider],
    ["prices", /Przedziały z minimum/, 10, "price", page.locator("#price-heading")],
  ] as const) {
    const list = page.locator(".summary-intervals").filter({ hasText: label });
    await drive(page, { type: "disclosure.set", id, open: true });
    await expect(list).toHaveAttribute("open", "");
    await list.locator("summary").press("Space");
    await expect(list).not.toHaveAttribute("open", "");
    await list.locator("summary").click();
    await list.getByRole("button").first().click();
    await expect(target).toBeFocused();
    await expect(slider).toHaveValue(String(index));
    await drive(page, { type: "interval.select", index: 51 });
    await drive(page, { type: "interval.select", index, focus });
    await expect(target).toBeFocused();
    await expect(slider).toHaveValue(String(index));
    await drive(page, { type: "disclosure.set", id, open: false });
    await expect(list).not.toHaveAttribute("open", "");
  }

  await byCommand(page, "interval.latest").click();
  const latest = await slider.inputValue();
  await drive(page, { type: "interval.select", index: 10 });
  await drive(page, { type: "interval.latest" });
  await expect(slider).toHaveValue(latest);
  expect((await state(page)).followingLatest).toBe(true);
});

const autumnDate = "2026-10-25";
const historicalDate = "2026-10-24";
const firstAutumnStart = "2026-10-25T00:15:00Z";
const secondAutumnStart = "2026-10-25T01:15:00Z";

function readingPath(path: string, date: string, start?: string) {
  return path + "?" + new URLSearchParams(start === undefined ? { date } : { date, start });
}

for (const path of ["/", "/poland-electricity-dashboard/"]) {
  test(`shares both instances of the autumn hour from ${path}`, async ({ page, browser }) => {
    const fresh = await browser.newContext();
    try {
      await fresh.route("**/api/v1/day?*", (route) => {
        const date = new URL(route.request().url()).searchParams.get("date")!;
        const day = fixtureDay(date);
        for (const index of [9, 13]) {
          const point = day.points[index]!;
          point.generationStart = day.points[index - 1]!.start;
          point.generationEnd = day.points[index + 2]!.end;
          point.demandMw = index === 9 ? 19_000 : 23_000;
          point.flows = [
            {
              country: "DE",
              from: "DE",
              to: "PL",
              mw: index * 10,
              signedImportMw: index * 10,
              kind: "physical",
              publishedAt: null,
            },
          ];
        }
        return route.fulfill({ json: day });
      });
      const reopened = await fresh.newPage();
      await reopened.clock.setFixedTime(new Date("2026-10-26T12:00:00Z"));

      await page.goto(path);
      for (const [index, start, offset, demand] of [
        [9, firstAutumnStart, "UTC+2", "19,00"],
        [13, secondAutumnStart, "UTC+1", "23,00"],
      ] as const) {
        await timelineSlider(page).fill(String(index));
        const link = page.getByRole("link", { name: "Udostępnij odczyt" });
        const href = new URL((await link.getAttribute("href"))!);
        expect(href.pathname).toBe(path);
        expect([...href.searchParams]).toEqual([
          ["date", autumnDate],
          ["start", new Date(start).toISOString()],
        ]);
        await reopened.goto(href.href);
        await expect(reopened.getByLabel("Dzień danych")).toHaveValue(autumnDate);
        await expect(timelineSlider(reopened)).toHaveValue(String(index));
        const quarterLabel = `02:15–02:30 (${offset})`;
        await expect(reopened.locator(".snapshot-heading")).toContainText(quarterLabel);
        const hourlyLabel = index === 9 ? "02:00 UTC+2–02:00 UTC+1" : "02:00–03:00 (UTC+1)";
        await expect(reopened.locator(".interval-label")).toHaveText(
          `Średnia godzinowa · ${hourlyLabel}`,
        );
        await expect(reopened.locator(".stat-value").first()).toContainText(demand);
        await expect(reopened.locator(".price-selected")).toContainText(`${200 + index},00`);
        await reopened.getByText("Tabela przepływów na granicach").click();
        const table = reopened.getByRole("table", { name: `Saldo dla Polski · ${quarterLabel}` });
        await expect(table.getByRole("row", { name: /Niemcy/ })).toContainText(`+${index * 10}`);
        await reopened.getByRole("button", { name: "Dane i metodologia" }).click();
        await expect(reopened.locator(".observation-context")).toContainText(quarterLabel);
        await expect(reopened.locator(".observation-context")).toContainText(hourlyLabel);
        await expect(reopened.locator(".observation-context")).toContainText(
          new Date(start).toISOString(),
        );
      }
    } finally {
      await fresh.close();
    }
  });
}

test("share links and the share command open the same URL", async ({ page, context }) => {
  await context.route("**/api/v1/day?*", (route) => route.fulfill({ json: fixtureDay() }));
  await drive(page, { type: "interval.select", index: 13 });
  const share = page.getByRole("link", { name: "Udostępnij odczyt" });
  const url = (await share.getAttribute("href"))!;
  for (const machine of [false, true]) {
    await checkPopup(page, share, { type: "interval.share" }, url, machine);
  }
});

test("Back and Forward restore exact selections without entries for hydration, repeats or hover", async ({
  page,
}) => {
  const length = () => page.evaluate(() => history.length);
  const initialLength = await length();
  const slider = timelineSlider(page);
  const first = readingPath("/", autumnDate, firstAutumnStart);
  await page.goto(first);
  await expect(slider).toHaveValue("9");
  await expect(page).toHaveURL(first);
  expect(await length()).toBe(initialLength + 1);

  await drive(page, { type: "interval.select", index: 9 });
  const charts = page.locator('svg[data-command="interval.select"]');
  await expect(charts).toHaveCount(2);
  for (const chart of await charts.all()) {
    await chart.locator(".quarter-target").nth(13).hover();
    await expect(page).toHaveURL(first);
    await expect(slider).toHaveValue("9");
  }
  expect(await length()).toBe(initialLength + 1);

  await slider.fill("13");
  const second = readingPath("/", autumnDate, new Date(secondAutumnStart).toISOString());
  await expect(page).toHaveURL(second);
  await drive(page, { type: "interval.select", index: 13 });
  expect(await length()).toBe(initialLength + 2);
  await page.goBack();
  await expect(page).toHaveURL(first);
  await expect(slider).toHaveValue("9");
  await page.goForward();
  await expect(page).toHaveURL(second);
  await expect(slider).toHaveValue("13");
});

test("returning to the latest quarter resumes following today across Warsaw midnight", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-10-24T21:59:50Z") });
  await page.goto("/");
  const date = page.getByLabel("Dzień danych");
  const slider = timelineSlider(page);
  await expect(date).toHaveValue(historicalDate);
  await slider.fill("9");
  await expect(page).toHaveURL(
    readingPath("/", historicalDate, fixtureDay(historicalDate).points[9]!.start),
  );
  await page.getByRole("button", { name: "Ostatni pomiar" }).click();
  await expect(page).toHaveURL("/");
  expect((await state(page)).followingLatest).toBe(true);
  await page.clock.setFixedTime(new Date("2026-10-24T22:00:20Z"));
  await page.clock.runFor(30_000);
  await expect(date).toHaveValue(autumnDate);
  await expect(slider).toHaveAttribute("max", "99");
  await expect(page).toHaveURL("/");
});

test("a slider drag previews intermediate quarters and adds one history entry on release", async ({
  page,
}) => {
  const slider = timelineSlider(page);
  await slider.fill("9");
  const first = page.url();
  const historyLength = await page.evaluate(() => history.length);
  await slider.scrollIntoViewIfNeeded();
  const box = (await slider.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, y, { steps: 5 });
  await expect(slider).not.toHaveValue("9");
  const middle = await slider.inputValue();
  await page.mouse.move(box.x + box.width + 5, y, { steps: 5 });
  await expect(slider).not.toHaveValue(middle);
  const final = await slider.inputValue();
  await expect(page).toHaveURL(first);
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
  await page.mouse.up();
  await expect(page).toHaveURL(
    readingPath("/", autumnDate, fixtureDay().points[Number(final)]!.start),
  );
  expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);
  await page.goBack();
  await expect(page).toHaveURL(first);
  await expect(slider).toHaveValue("9");
});

test("invalid dates use today; missing, malformed and out-of-day starts use that day's default", async ({
  page,
}) => {
  const slider = timelineSlider(page);
  const defaultQuarter = await slider.inputValue();
  await page.goto(readingPath("/", "2026-02-30", secondAutumnStart));
  await expect(page.getByLabel("Dzień danych")).toHaveValue(autumnDate);
  await expect(slider).toHaveValue(defaultQuarter);
  for (const start of [undefined, "incorrect", secondAutumnStart, "2026-10-24T01:16:00Z"]) {
    await page.goto(readingPath("/", historicalDate, start));
    await expect(page.getByLabel("Dzień danych")).toHaveValue(historicalDate);
    await expect(slider).toHaveValue("95");
    expect((await state(page)).followingLatest).toBe(true);
  }
});

test("failed linked day restored from history retains its quarter for retry", async ({ page }) => {
  const href = readingPath("/", historicalDate, "2026-10-24T01:15:00Z");
  const slider = timelineSlider(page);
  await page.goto(href);
  await expect(slider).toHaveValue("13");
  await drive(page, { type: "date.today" });
  await expect(slider).toHaveAttribute("max", "99");
  await page.route("**/api/v1/day?date=2026-10-24", (route) => route.fulfill({ status: 503 }), {
    times: 1,
  });
  await page.goBack();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(href);
  await expect(page.getByLabel("Dzień danych")).toHaveValue(historicalDate);
  await expect(page.locator(".stats-grid")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Udostępnij odczyt" })).toHaveCount(0);
  expect((await state(page)).selectedInterval).toBeNull();
  await page.getByRole("button", { name: "Spróbuj ponownie" }).click();
  await expect(slider).toHaveValue("13");
  await expect(page).toHaveURL(href);
});

test("a disclosure is unavailable when there is no list to expand", async ({ page }) => {
  const details = page.locator(".summary-intervals").filter({ hasText: "Przedziały z minimum" });
  await drive(page, { type: "disclosure.set", id: "prices", open: true });
  await expect(details).toHaveAttribute("open", "");
  await page.route("**/api/v1/day?*", (route) => route.fulfill({ json: fixtureDay() }), {
    times: 1,
  });
  await drive(page, { type: "day.refresh" });
  await expect(details).toHaveCount(0);
  expect((await state(page)).disclosures.prices).toBe(false);
  expect(
    await page.evaluate(() =>
      [true, false].map((open) =>
        window.dashboard.dispatch({ type: "disclosure.set", id: "prices", open }),
      ),
    ),
  ).toEqual([
    { ok: false, error: "Disclosure is not available" },
    { ok: false, error: "Disclosure is not available" },
  ]);

  await drive(page, { type: "day.refresh" });
  await expect(details).toBeVisible();
  await expect(details).not.toHaveAttribute("open", "");
  expect((await state(page)).disclosures.prices).toBe(false);
});

test("chart mode, tariffs, and panel disclosures have click and command parity", async ({
  page,
}) => {
  const timeline = byCommand(page, "timeline.view");
  for (const [index, view] of ["mix", "demand"].entries()) {
    const button = timeline.nth(index);
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await drive(page, { type: "timeline.view", view: view === "mix" ? "demand" : "mix" });
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await drive(page, { type: "timeline.view", view: view === "mix" ? "mix" : "demand" });
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
  for (const [index, tariff] of (["G11", "G12", "dynamic", "PV"] as const).entries()) {
    const button = byCommand(page, "tariff.select").nth(index);
    await button.click();
    const copy = await page.locator(".tariff-explanation").innerText();
    await drive(page, { type: "tariff.select", tariff: tariff === "G11" ? "PV" : "G11" });
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await drive(page, { type: "tariff.select", tariff });
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".tariff-explanation")).toHaveText(copy, { useInnerText: true });
  }
  for (const [id, selector] of [
    ["coverage", ".summary-coverage"],
    ["borders", ".border-readings"],
  ] as const) {
    const details = page.locator(selector);
    await details.locator("summary").press("Enter");
    await expect(details).toHaveAttribute("open", "");
    await drive(page, { type: "disclosure.set", id, open: false });
    await expect(details).not.toHaveAttribute("open", "");
    await drive(page, { type: "disclosure.set", id, open: true });
    await expect(details).toHaveAttribute("open", "");
  }
});

for (const machine of [true, false]) {
  const method = machine ? "commands" : "clicks";
  test(`evidence, downloads and external links work via ${method}`, async ({ page }) => {
    const dialog = page.getByRole("dialog");
    const source = dialog.locator('[data-source="generation"]');
    if (machine) await drive(page, { type: "evidence.open", source: "generation" });
    else await page.locator(".stat").first().click();
    await expect(source).toBeFocused();
    for (const [link, locator, url] of [
      ["provider", source.getByRole("link").first(), "https://example.com/"],
      ["endpoint", source.getByRole("link").last(), "https://example.com/data"],
    ] as const) {
      await checkPopup(
        page,
        locator,
        { type: "source.open", source: "generation", link },
        url,
        machine,
      );
    }
    if (machine) await drive(page, { type: "evidence.close" });
    else await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    const started = page.waitForEvent("download");
    if (machine) await drive(page, { type: "csv.download" });
    else await byCommand(page, "csv.download").click();
    expect((await started).suggestedFilename()).toBe("prad-polski-2026-10-25.csv");
    await checkPopup(
      page,
      page.getByRole("link", { name: /Energetyczny Kompas/ }),
      { type: "navigate", to: "compass" },
      "https://www.energetycznykompas.pl/",
      machine,
    );
  });

  test(`overview opens in a new tab and local navigation works via ${method}`, async ({ page }) => {
    const origin = page.url();
    const overview = page.getByRole("link", { name: "Przegląd" });
    const tab = page.context().waitForEvent("page");
    if (machine) await drive(page, { type: "navigate", to: "overview", newTab: true });
    else await overview.click({ button: "middle" });
    const opened = await tab;
    await expect(opened).toHaveURL(new URL("#main", origin).href);
    await expect(timelineSlider(opened)).toHaveAttribute("max", "99");
    await expect(page).toHaveURL(origin);
    await opened.close();
    for (const [to, label, path] of [
      ["overview", "Przegląd", /#main$/],
      ["stories", "Podsumowanie dnia", /#stories-heading$/],
      ["home", /strona główna/, /\/$/],
    ] as const) {
      if (machine) await drive(page, { type: "navigate", to });
      else await page.getByRole("link", { name: label }).click();
      await expect(page).toHaveURL(path);
      await expect(timelineSlider(page)).toBeVisible();
    }
  });
}

test("home navigation stays inside the deployed base path", async ({ page }) => {
  const home = page.getByRole("link", { name: /strona główna/ });
  for (const base of ["/", "/poland-electricity-dashboard", "/poland-electricity-dashboard/"]) {
    await page.goto(readingPath(base, autumnDate, firstAutumnStart));
    await expect(home).toBeVisible();
    await home.click();
    await page.waitForURL((url) => url.pathname === base && url.search === "" && url.hash === "");
  }

  const crafted = new URL(
    readingPath("/", autumnDate, firstAutumnStart),
    new URL(page.url()).origin,
  );
  crafted.pathname = "//evil.com";
  await page.goto(crafted.href);
  await expect(home).toBeVisible();
  await home.click();
  await page.waitForURL(
    (url) =>
      url.origin === crafted.origin &&
      url.pathname === "//evil.com" &&
      url.search === "" &&
      !url.hash,
  );
});

test("plain link clicks dispatch while all primary click modifiers keep browser defaults", async ({
  page,
}) => {
  const defaultPrevented = await page.getByRole("link", { name: "Przegląd" }).evaluate((link) => {
    function prevented(modifiers: MouseEventInit) {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...modifiers });
      let observed = false;
      document.addEventListener(
        "click",
        () => {
          observed = event.defaultPrevented;
          event.preventDefault();
        },
        { once: true },
      );
      link.dispatchEvent(event);
      return observed;
    }
    return [
      prevented({}),
      prevented({ altKey: true }),
      prevented({ ctrlKey: true }),
      prevented({ metaKey: true }),
      prevented({ shiftKey: true }),
    ];
  });
  expect(defaultPrevented).toEqual([true, false, false, false, false]);
});

async function checkPopup(
  page: Page,
  locator: Locator,
  action: Command,
  url: string,
  machine: boolean,
) {
  const opened = page.waitForEvent("popup");
  if (machine) await drive(page, action);
  else await locator.click();
  const popup = await opened;
  await expect(popup).toHaveURL(url);
  await popup.close();
}

test("all interactive elements declare a supported command and the API is observable", async ({
  page,
}) => {
  await drive(page, { type: "disclosure.set", id: "solar", open: true });
  await drive(page, { type: "evidence.open" });
  const missing = await page
    .locator(
      "button,a[href],input,select,textarea,summary,dialog,[contenteditable],svg[role=img][data-command],.quarter-target,[role=button],[role=slider],[role=tab]",
    )
    .evaluateAll((elements) =>
      elements.flatMap((element) => {
        const command = element.getAttribute("data-command");
        return command && window.dashboard.commands.some((known) => known === command)
          ? []
          : [element.outerHTML.slice(0, 180)];
      }),
    );
  expect(missing).toEqual([]);
  const observed = await page.evaluate(async () => {
    const api = window.dashboard;
    const copy = api.getState();
    copy.disclosures.solar = false;
    const unchanged = api.getState().disclosures.solar;
    const rejected: unknown = Reflect.apply((action: Command) => api.dispatch(action), null, [
      { type: "interval.select", index: "0" },
    ]);
    const outOfRange = api.dispatch({ type: "interval.select", index: 100 });
    const update = await new Promise<string | null>((resolve) => {
      const unsubscribe = api.subscribe((snapshot) => {
        unsubscribe();
        resolve(snapshot.tariff);
      });
      api.dispatch({ type: "tariff.select", tariff: "dynamic" });
    });
    return { unchanged, rejected, outOfRange, update };
  });
  expect(observed).toMatchObject({
    unchanged: true,
    rejected: { ok: false },
    outOfRange: { ok: false },
    update: "dynamic",
  });
});

test("a throwing subscriber does not interrupt other subscribers or the dashboard", async ({
  page,
}) => {
  const logged = page.waitForEvent("console", {
    predicate: (message) =>
      message.type() === "error" && message.text().includes("Dashboard subscriber failed"),
  });
  const notified = await page.evaluate(async () => {
    const api = window.dashboard;
    const stop = api.subscribe(() => {
      throw new Error("fixture subscriber error");
    });
    try {
      return await new Promise<string | null>((resolve) => {
        const unsubscribe = api.subscribe((snapshot) => {
          unsubscribe();
          resolve(snapshot.tariff);
        });
        api.dispatch({ type: "tariff.select", tariff: "dynamic" });
      });
    } finally {
      stop();
    }
  });
  // Firefox renders an Error argument as just "Error" in ConsoleMessage.text().
  const error = (await logged).args()[1];
  expect(await error?.evaluate((value: unknown) => value instanceof Error && value.message)).toBe(
    "fixture subscriber error",
  );
  expect(notified).toBe("dynamic");
  await expect(page.getByRole("button", { name: "Dynamiczna" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
