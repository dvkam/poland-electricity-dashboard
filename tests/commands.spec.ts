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

function byCommand(page: Page, type: Command["type"]) {
  return page.locator(`[data-command="${type}"]`);
}

test.beforeEach(async ({ page, context }) => {
  await page.clock.setFixedTime(new Date("2026-10-25T18:00:00Z"));
  await context.route(/https:\/\/(www\.energetycznykompas\.pl|example\.com)\//, (route) =>
    route.fulfill({ body: "External destination fixture" }),
  );
  await page.route("**/api/v1/day?*", (route) => {
    const date = new URL(route.request().url()).searchParams.get("date")!;
    const day = fixtureDay(date);
    day.points[11]!.rcePlnMwh = day.points[10]!.rcePlnMwh;
    for (const id of ["flows", "prices", "guidance"] as const) {
      day.sources.push({ ...day.sources[0]!, id, name: id });
    }
    return route.fulfill({ json: day });
  });
  await page.goto("/");
  await expect(page.getByRole("slider")).toBeVisible();
});

test("date controls, refresh, and retry use the same loading path", async ({ page }) => {
  const date = page.getByLabel("Dzień danych");
  const slider = page.getByRole("slider");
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
    await expect(page.getByRole("alert")).toContainText("Nie udało się odświeżyć");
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
  const slider = page.getByRole("slider");
  await drive(page, { type: "interval.select", index: 51 });
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("52");
  const snapshot = await page.locator(".snapshot-heading").innerText();
  await drive(page, { type: "interval.select", index: 51 });
  await drive(page, { type: "interval.select", index: 52 });
  await expect(page.locator(".snapshot-heading")).toHaveText(snapshot, { useInnerText: true });

  for (const chart of await page.locator('svg[data-command="interval.select"]').all()) {
    await drive(page, { type: "interval.select", index: 47 });
    await chart.hover({ position: { x: 95, y: 50 } });
    await expect(slider).not.toHaveValue("47");
    const selected = Number(await slider.inputValue());
    await drive(page, { type: "interval.select", index: 47 });
    await drive(page, { type: "interval.select", index: selected });
    await expect(slider).toHaveValue(String(selected));
  }

  for (const [id, label, index, focus, target] of [
    ["solar", /Przedziały z maksimum/, 0, "timeline", slider],
    ["renewables", /Pomiary w obliczeniu/, 0, "timeline", slider],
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

test("evidence, downloads and navigation share browser-visible effects", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  const source = dialog.locator('[data-source="generation"]');
  for (const machine of [true, false]) {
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
    const overview = page.getByRole("link", { name: "Przegląd" });
    const tab = page.context().waitForEvent("page");
    if (machine) await drive(page, { type: "navigate", to: "overview", newTab: true });
    else await overview.click({ button: "middle" });
    const opened = await tab;
    await expect(opened).toHaveURL(/#main$/);
    await opened.close();
    for (const [to, label, path] of [
      ["overview", "Przegląd", /#main$/],
      ["stories", "Dzisiaj w energetyce", /#stories-heading$/],
      ["home", /strona główna/, /\/$/],
    ] as const) {
      if (machine) await drive(page, { type: "navigate", to });
      else await page.getByRole("link", { name: label }).click();
      await expect(page).toHaveURL(path);
      await expect(page.getByRole("slider")).toBeVisible();
    }
  }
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
      "button,a[href],input,select,textarea,summary,dialog,[contenteditable],svg[role=img][data-command],[role=button],[role=slider],[role=tab]",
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
  expect((await logged).text()).toContain("fixture subscriber error");
  expect(notified).toBe("dynamic");
  await expect(page.getByRole("button", { name: "Dynamiczna" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
