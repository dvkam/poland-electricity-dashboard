import { expect, test } from "@playwright/test";
import { createServer, get } from "node:http";
import { fixtureDay } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-25T12:00:00Z") });
});

test("an unchanged reload checks the server and the next poll displays a source revision", async ({
  page,
  baseURL,
  browserName,
}) => {
  const day = fixtureDay();
  let etag = '"original"';
  const requests: { validator: string | undefined; status: number }[] = [];
  // Playwright routing disables Chromium's HTTP cache.
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", baseURL);
    if (url.pathname !== "/api/v1/day") {
      get(url, (upstream) => {
        response.writeHead(upstream.statusCode ?? 502, upstream.headers);
        upstream.pipe(response);
      }).on("error", () => response.writeHead(502).end());
      return;
    }
    const validator = request.headers["if-none-match"];
    const status = validator === etag ? 304 : 200;
    requests.push({ validator, status });
    response.writeHead(status, {
      "Cache-Control": "private, no-cache",
      "Content-Type": "application/json",
      ETag: etag,
    });
    response.end(status === 304 ? undefined : JSON.stringify(day));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture server port");
    const stats = page.locator(".stats-grid");
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await expect(stats).toBeVisible();
    expect(requests[0]).toEqual({ validator: undefined, status: 200 });

    const beforeReload = requests.length;
    await page.reload();
    await expect(stats).toBeVisible();
    const reloaded = requests.slice(beforeReload);
    // Playwright WebKit can fetch the full body without caching the previous ETag.
    if (browserName === "webkit") {
      expect(reloaded.length).toBeGreaterThan(0);
      for (const request of reloaded) {
        expect([
          { validator: undefined, status: 200 },
          { validator: '"original"', status: 304 },
        ]).toContainEqual(request);
      }
    } else {
      expect(reloaded).toContainEqual({ validator: '"original"', status: 304 });
    }

    etag = '"revised"';
    for (const point of day.points) point.renewablePercent = 87;
    await page.clock.fastForward(300_100);
    await expect(stats.locator(".stat-renewable .stat-value")).toHaveText("87,0%");
    const poll = requests.at(-1);
    expect(poll?.status).toBe(200);
    if (browserName === "webkit") expect([undefined, '"original"']).toContain(poll?.validator);
    else expect(poll?.validator).toBe('"original"');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

for (const outcome of ["fresh", "failed"] as const) {
  test(`a pending source refresh delivers its ${outcome} result without a manual reload`, async ({
    page,
  }) => {
    const pending = fixtureDay();
    Object.assign(pending.sources[0]!, { cached: true, revalidating: true });
    const completed = fixtureDay();
    if (outcome === "failed") {
      Object.assign(completed.sources[0]!, {
        cached: true,
        error: "Upłynął czas na pobranie raportu.",
      });
    } else {
      completed.points.forEach((p) => {
        p.renewablePercent = 87;
      });
    }
    let waiting = false;
    let followups = 0;
    const release = Promise.withResolvers<void>();
    await page.route("**/api/v1/day?*", async (route) => {
      if (!waiting) return route.fulfill({ json: pending });
      followups++;
      await release.promise;
      await route.fulfill({ json: completed });
    });
    const linkedReading =
      "/?" + new URLSearchParams({ date: pending.date, start: pending.points[13]!.start });
    await page.goto(outcome === "fresh" ? linkedReading : "/");
    await expect(page.locator(".stats-grid")).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: "Błąd pobierania lub zapisu danych" }),
    ).toHaveCount(0);
    const slider = page.getByRole("slider", { name: "Wybierz kwadrans", exact: true });
    if (outcome === "failed") await slider.fill("13");
    await expect(slider).toHaveValue("13");
    waiting = true;
    await page.clock.fastForward(5_100);
    await expect.poll(() => followups).toBe(1);
    await page.clock.fastForward(35_000);
    expect(followups).toBe(1);
    release.resolve();
    if (outcome === "failed") {
      await expect(
        page.getByRole("status").filter({ hasText: "Błąd pobierania lub zapisu danych" }),
      ).toBeVisible();
    } else {
      await expect(page.locator(".stats-grid")).toContainText("87");
    }
    await expect(slider).toHaveAttribute("aria-valuetext", "02:15–02:30 (UTC+1)");
    if (outcome === "fresh") {
      await expect(page).toHaveURL(linkedReading);
      expect(await page.evaluate(() => window.dashboard.getState().followingLatest)).toBe(false);
    }
    await page.clock.fastForward(15_000);
    expect(followups).toBe(1);
    await page.clock.fastForward(300_000);
    await expect.poll(() => followups).toBe(2);
  });
}

test("changing date cancels the pending follow-up for the previous day", async ({ page }) => {
  let previousRequests = 0;
  let selectedRequests = 0;
  await page.route("**/api/v1/day?*", (route) => {
    const date = new URL(route.request().url()).searchParams.get("date")!;
    const day = fixtureDay(date);
    if (date === "2026-10-25") {
      previousRequests++;
      Object.assign(day.sources[0]!, { cached: true, revalidating: true });
    } else {
      selectedRequests++;
    }
    return route.fulfill({ json: day });
  });
  await page.goto("/");
  await expect(page.locator(".stats-grid")).toBeVisible();
  const previousTotal = previousRequests;
  await page.getByLabel("Dzień danych").fill("2026-03-29");
  await expect(page.getByRole("slider", { name: "Wybierz kwadrans" })).toHaveAttribute("max", "91");
  const selectedTotal = selectedRequests;
  await page.clock.fastForward(15_000);
  expect(previousRequests).toBe(previousTotal);
  expect(selectedRequests).toBe(selectedTotal);
});

test("a failed preload is handled before React starts and can be retried", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let offline = true;
  await page.route("**/api/v1/day?*", (route) =>
    offline ? route.abort("connectionfailed") : route.fulfill({ json: fixtureDay() }),
  );
  await page.goto("/");
  await expect(page.getByText("Nie udało się pobrać danych.", { exact: false })).toBeVisible();
  expect(errors).toEqual([]);
  offline = false;
  await page.getByRole("button", { name: "Spróbuj ponownie" }).click();
  await expect(page.locator(".stats-grid")).toBeVisible();
});

test("failed poll after a pending refresh shows the actual retry interval", async ({ page }) => {
  const day = fixtureDay();
  Object.assign(day.sources[0]!, { cached: true, revalidating: true });
  let calls = 0;
  let offline = false;
  await page.route("**/api/v1/day?*", (route) => {
    calls++;
    return offline ? route.fulfill({ status: 503 }) : route.fulfill({ json: day });
  });
  await page.goto("/");
  const refresh = page.locator('[data-command="day.refresh"]');
  await expect(refresh).toContainText("5 s");
  offline = true;
  await page.clock.fastForward(5_100);
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(refresh).toContainText("5 min");
  const failed = calls;
  await page.clock.fastForward(10_000);
  expect(calls).toBe(failed);
  await page.clock.fastForward(290_100);
  await expect.poll(() => calls).toBeGreaterThan(failed);
});
