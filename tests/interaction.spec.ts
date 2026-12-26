import { expect, test } from "@playwright/test";
import { fixtureDay } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-25T18:00:00Z"));
  await page.route("**/api/v1/day?*", (route) => route.fulfill({ json: fixtureDay() }));
});

test("canceling a slider gesture restores the committed reading without touching history", async ({
  page,
}) => {
  await page.goto("/");
  const timeline = page.locator("#timeline-slider");
  const price = page.locator("#price-slider");
  await expect(timeline).toBeVisible();
  const snapshot = () =>
    page.evaluate(() => ({
      state: window.dashboard.getState(),
      url: location.href,
      count: history.length,
    }));
  for (const slider of [timeline, price]) {
    const before = await snapshot();
    const pointer = { pointerId: 7, pointerType: "touch", isPrimary: true, button: 0 };
    await slider.dispatchEvent("pointerdown", pointer);
    await slider.fill("13");
    await expect(timeline).toHaveValue("13");
    await expect(price).toHaveValue("13");
    // Browsers take over a vertical scroll that started on a range input.
    await slider.dispatchEvent("pointercancel", pointer);
    await expect(timeline).toHaveValue(String(before.state.selectedInterval));
    await expect(price).toHaveValue(String(before.state.selectedInterval));
    expect(await snapshot()).toEqual(before);
    await slider.fill("9");
    await expect(timeline).toHaveValue("9");
    await expect(price).toHaveValue("9");
  }
});

test("external commands take precedence over a later slider release", async ({ page }) => {
  await page.goto("/");
  const slider = page.locator("#timeline-slider");
  const pointer = { pointerId: 7, pointerType: "touch", isPrimary: true, button: 0 };
  for (const command of [
    { type: "interval.cancel" },
    { type: "interval.latest" },
    { type: "interval.select", index: 42 },
  ] as const) {
    await slider.fill("87");
    await slider.dispatchEvent("pointerdown", pointer);
    await slider.fill("13");
    await expect(page.locator("#price-slider")).toHaveValue("13");
    // A command and release can occur in the same task, before React re-renders.
    const expected = await slider.evaluate(
      (node, { command, pointer }) => {
        const result = window.dashboard.dispatch(command);
        const url = location.href;
        const count = history.length;
        const index =
          command.type === "interval.latest"
            ? window.dashboard.getState().latestInterval
            : command.type === "interval.select"
              ? command.index
              : 87;
        node.dispatchEvent(new PointerEvent("pointerup", { ...pointer, bubbles: true }));
        return { result, url, count, index };
      },
      { command, pointer },
    );
    expect(expected.result).toEqual({ ok: true });
    expect(page.url()).toBe(expected.url);
    expect(await page.evaluate(() => history.length)).toBe(expected.count);
    await expect(slider).toHaveValue(String(expected.index));
    await expect(page.locator("#price-slider")).toHaveValue(String(expected.index));
  }
});

test("switching chart mode or tariff mid-reveal keeps the panel from dimming again", async ({
  page,
}) => {
  await page.goto("/");
  await page.addStyleTag({ content: ":root { --reveal-duration-ms: 60000; }" });
  for (const [controls, selector] of [
    [".segmented button", ".chart-container"],
    [".tariff-choices button", ".tariff-explanation"],
  ] as const) {
    const buttons = page.locator(controls);
    const panel = page.locator(selector);
    await buttons.last().click();
    const before = await panel.evaluate((node) => {
      const reveal = node.getAnimations().find((animation) => animation.id === "trigger-reveal")!;
      reveal.pause();
      reveal.currentTime = 18000;
      return Number(getComputedStyle(node).opacity);
    });
    await buttons.first().click();
    await expect(buttons.first()).toHaveAttribute("aria-pressed", "true");
    const after = await panel.evaluate((node) => Number(getComputedStyle(node).opacity));
    expect(after).toBeGreaterThanOrEqual(before - 0.001);
    await buttons.last().press("Enter");
    await expect(panel).toHaveCSS("transform", "none");
    await expect(panel).toHaveCSS("opacity", "1");
  }
});

test("the footer appears with the result, including after a failed first request", async ({
  page,
}) => {
  const request = Promise.withResolvers<void>();
  await page.route("**/api/v1/day?*", async (route) => {
    await request.promise;
    await route.fulfill({ status: 503 });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const footer = page.getByRole("contentinfo");
  try {
    await expect(page.locator(".loading-state")).toBeVisible();
    expect(await footer.isVisible()).toBe(false);
  } finally {
    request.resolve();
  }
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(footer).toBeVisible();
  await page.route("**/api/v1/day?*", (route) => route.fulfill({ json: fixtureDay() }));
  await page.locator('[data-command="day.retry"]').click();
  await expect(page.locator("#timeline-slider")).toBeVisible();
  await expect(footer).toBeVisible();
});

test.describe("touchscreen", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  for (const width of [320, 390]) {
    test(`missing readings and DST labels keep the slider aligned at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      const day = fixtureDay();
      Object.assign(day.points[13]!, { generationStart: null, generationEnd: null });
      await page.route("**/api/v1/day?*", (route) => route.fulfill({ json: day }));
      await page.goto("/");
      const slider = page.locator("#timeline-slider");
      await expect(slider).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const offset = () =>
        slider.evaluate(
          (node) =>
            node.getBoundingClientRect().top -
            document.querySelector(".segmented")!.getBoundingClientRect().top,
        );
      const before = await offset();
      for (const index of ["11", "13"]) {
        await slider.fill(index);
        await expect(page.locator("#price-slider")).toHaveValue(index);
        if (index === "11")
          await expect(page.locator(".interval-label")).toContainText(/UTC\+2.*UTC\+1/);
        expect(await offset()).toBeCloseTo(before, 0);
      }
    });
  }

  test("tapping Today leaves no sticky hover tint", async ({ page }) => {
    await page.goto("/");
    const today = page.locator(".today-button");
    const color = await today.evaluate((node) => getComputedStyle(node).backgroundColor);
    await today.tap();
    await today.evaluate(async (node) => {
      await Promise.all(node.getAnimations().map((animation) => animation.finished));
    });
    await expect(today).toHaveCSS("background-color", color, { timeout: 1000 });
  });
});

test("chart space is reserved before the first resize callback", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.addInitScript(() => {
    window.ResizeObserver = class extends ResizeObserver {
      override observe() {
        /* Keep both charts at their initial viewBox. */
      }
    };
  });
  await page.goto("/");
  await expect(page.locator("#timeline-slider")).toBeVisible();
  for (const selector of [".chart-container svg", ".price-chart"]) {
    const geometry = await page.locator(selector).evaluate((node) => {
      if (!(node instanceof SVGSVGElement)) throw new Error("Missing chart");
      return {
        rendered: node.getBoundingClientRect().height,
        expected: node.viewBox.baseVal.height,
      };
    });
    expect(geometry.rendered).toBeCloseTo(geometry.expected, 0);
  }
});
