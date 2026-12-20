import { expect, test } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { fixtureDay } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-25T22:55:00Z"));
  const day = fixtureDay();
  day.sources.push({ ...day.sources[0]!, id: "prices", name: "PSE RCE" });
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
  const priceSource = page.locator(".price-panel .icon-button");
  await checkAnchor(priceSource, dialog);
  await expect(dialog.locator('[data-source="prices"]')).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.locator('[data-source="prices"] a').first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(priceSource).toBeFocused();
  await checkAnchor(page.locator(".stat").first(), dialog);
  await page.keyboard.press("Escape");
  const border = page.locator(".border-readings");
  await checkAnchor(border.locator("summary"), border.locator(":scope > div"));
  await checkAnchor(
    page.getByRole("button", { name: "Stała · G11" }),
    page.locator(".tariff-explanation"),
  );
  await checkAnchor(
    page.getByRole("button", { name: "Zapotrzebowanie", exact: true }),
    page.locator(".chart-container"),
  );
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
      page.getByRole("button", { name: "Stała · G11", exact: true }),
      page.locator(".tariff-explanation"),
    ],
  ] as const) {
    await button.click();
    expect(await revealCount(panel)).toBe(1);
    await expect.poll(() => revealCount(panel)).toBe(0);
    await button.click();
    expect(await revealCount(panel)).toBe(0);
  }
});
