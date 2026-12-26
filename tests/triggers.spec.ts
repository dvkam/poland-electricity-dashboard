import { expect, test } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { fixtureDay } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-25T22:55:00Z"));
  const day = fixtureDay();
  day.sources.push({ ...day.sources[0]!, id: "flows", name: "PSE flows" });
  day.sources.push({ ...day.sources[0]!, id: "prices", name: "PSE RCE" });
  day.sources[0]!.error = "x".repeat(250);
  day.points[14]!.rcePlnMwh = day.points[10]!.rcePlnMwh;
  await page.route("**/api/v1/day?*", (route) => route.fulfill({ json: day }));
  await page.goto("/");
});

async function checkAnchor(trigger: Locator, panel: Locator) {
  await trigger.scrollIntoViewIfNeeded();
  const center = await trigger.evaluate((button) => {
    const box = button.getBoundingClientRect();
    return [box.left + box.width / 2, box.top + box.height / 2];
  });
  await trigger.click();
  await expect
    .poll(() =>
      panel.evaluate((el) => {
        if (!(el instanceof HTMLElement) || !el.style.transformOrigin) return [];
        const rect = el.getBoundingClientRect();
        const [x, y] = el.style.transformOrigin.split(" ").map(parseFloat);
        return [Math.round(rect.x + x!), Math.round(rect.y + y!)];
      }),
    )
    .toEqual(center.map(Math.round));
}

test("pointer reveals follow the calling control and source focus returns there", async ({
  page,
}) => {
  const dialog = page.getByRole("dialog");
  const openers = page.locator('[data-command="evidence.open"]');
  const targets = [
    null,
    null,
    "generation",
    "generation",
    "generation",
    "prices",
    "flows",
    "prices",
    null,
  ];
  await expect(openers).toHaveCount(targets.length);
  for (const [index, source] of targets.entries()) {
    const opener = openers.nth(index);
    await checkAnchor(opener, dialog);
    if (source) {
      const card = dialog.locator(`[data-source="${source}"]`);
      await expect(card).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(card.getByRole("link").first()).toBeFocused();
    } else {
      await expect(dialog.getByRole("button")).toBeFocused();
      await expect(dialog.locator(".dialog-intro")).toBeInViewport();
    }
    await page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
  }
});

test("all disclosures, chart modes and tariffs use their own opener", async ({ page }) => {
  const disclosures = page.locator(".disclosure");
  await expect(disclosures).toHaveCount(5);
  for (const disclosure of await disclosures.all()) {
    const toggle = disclosure.locator("summary");
    await checkAnchor(toggle, disclosure.locator(":scope > div"));
    await toggle.click();
    await expect(disclosure.locator(":scope > div")).toHaveCount(0);
  }
  for (const button of await page.locator(".tariff-choices button").all()) {
    await checkAnchor(button, page.locator(".tariff-explanation"));
  }
  const modes = page.locator(".segmented button");
  await checkAnchor(modes.last(), page.locator(".chart-container"));
  await checkAnchor(modes.first(), page.locator(".chart-container"));
});

test("source navigation keeps focus below the header and resets general content", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const priceSource = page.locator(".price-panel .icon-button");
  await priceSource.press("Enter");
  const dialog = page.getByRole("dialog");
  const card = dialog.locator('[data-source="prices"]');
  await expect(card).toBeFocused();
  const header = await dialog.locator(".dialog-heading").boundingBox();
  const headerBottom = header!.y + header!.height;
  expect((await card.boundingBox())!.y).toBeGreaterThan(headerBottom);
  await page.keyboard.press("Shift+Tab");
  const previous = dialog.locator('[data-source="flows"] .source-endpoint');
  await expect(previous).toBeFocused();
  expect((await previous.boundingBox())!.y).toBeGreaterThan(headerBottom);
  await page.keyboard.press("Escape");
  await expect(priceSource).toBeFocused();
  await page.locator(".warning-banner button").press("Enter");
  await expect(dialog.locator(".dialog-intro")).toBeInViewport();
  await expect(dialog.locator(".source-error")).toHaveText("x".repeat(250));
  for (const container of [dialog, dialog.locator(".dialog-content")]) {
    expect(await container.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});

test("paging from Close scrolls methodology without moving the underlying page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const opener = page.getByRole("button", { name: "Dane i metodologia" });
  await opener.press("Enter");
  const close = page.getByRole("button", { name: "Zamknij panel źródeł" });
  await expect(close).toBeFocused();
  const initialY = await page.evaluate(() => window.scrollY);
  const body = page.locator(".dialog-content");
  await page.keyboard.press("PageDown");
  expect(await body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(close).toBeFocused();
  await expect(close).toBeInViewport();
  await page.keyboard.press("PageUp");
  expect(await body.evaluate((element) => element.scrollTop)).toBe(0);
  await page.keyboard.press("End");
  await expect(body.locator(".methodology p").last()).toBeInViewport();
  await page.keyboard.press("Home");
  await expect(body.locator(".dialog-intro")).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(initialY);
  await page.keyboard.press("Space");
  await expect(opener).toBeFocused();
});

test("keyboard and reduced-motion users can open and close immediately", async ({ page }) => {
  const disclosure = page.locator(".summary-coverage");
  await disclosure.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(disclosure.locator(".coverage-grid")).toBeVisible();
  await expect(disclosure.locator(":scope > div")).not.toHaveAttribute("style", /transform-origin/);
  await page.keyboard.press("Enter");
  await expect(disclosure.locator(".coverage-grid")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const trigger = page.locator(".stat").first();
  await trigger.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog")).not.toHaveAttribute("style", /transform-origin/);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("rapid activation leaves the disclosure in the last requested state", async ({ page }) => {
  const disclosure = page.locator(".summary-coverage");
  const summary = disclosure.locator("summary");
  await summary.click();
  await expect(disclosure.locator(".coverage-grid")).toBeVisible();
  await summary.dblclick();
  await expect(disclosure.locator(".coverage-grid")).toBeVisible();
  await summary.press("Space");
  await expect(disclosure.locator(".coverage-grid")).toHaveCount(0);
  await summary.press("Space");
  await expect(disclosure.locator(".coverage-grid")).toBeVisible();
  await expect(disclosure.locator(":scope > div")).not.toHaveAttribute("style", /transform-origin/);
});

test("keyboard Stat evidence opening and quarter slider stay in sync", async ({ page }) => {
  const priceStat = page.locator(".stat").nth(3);
  await priceStat.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toHaveAttribute("style", /transform-origin/);
  await expect(dialog.locator('[data-source="prices"]')).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(priceStat).toBeFocused();

  const timelineSlider = page.locator("#timeline-slider");
  const priceSlider = page.locator("#price-slider");
  const initialValue = await timelineSlider.inputValue();
  await timelineSlider.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(timelineSlider).toHaveValue(String(Number(initialValue) - 1));
  await expect(priceSlider).toHaveValue(String(Number(initialValue) - 1));
});

test("reselecting the active chart mode or tariff does not replay its entrance", async ({
  page,
}) => {
  // Keep the first animation observable even on slow CI workers.
  await page.addStyleTag({ content: ":root { --reveal-duration-ms: 60000; }" });
  const revealCount = (panel: Locator) =>
    panel.evaluate(
      (element) =>
        element.getAnimations().filter((animation) => animation.id === "trigger-reveal").length,
    );

  for (const [button, panel] of [
    [
      page.getByRole("button", { name: "Zapotrzebowanie", exact: true }),
      page.locator(".chart-container"),
    ],
    [
      page.getByRole("button", { name: "G11 · jedna strefa", exact: true }),
      page.locator(".tariff-explanation"),
    ],
  ] as const) {
    await button.click();
    expect(await revealCount(panel)).toBe(1);
    await panel.evaluate((element) => {
      for (const animation of element.getAnimations()) animation.finish();
    });
    await expect.poll(() => revealCount(panel)).toBe(0);
    await button.click();
    expect(await revealCount(panel)).toBe(0);
  }
});
