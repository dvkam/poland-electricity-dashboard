import { parseArgs } from "node:util";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";
import type { Request, Response } from "@playwright/test";
import { z } from "zod";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://127.0.0.1:8088" },
    now: { type: "string", default: new Date().toISOString() },
    history: { type: "string" },
    json: { type: "boolean" },
    help: { type: "boolean" },
  },
});

if (values.help) {
  console.log(`pnpm install --frozen-lockfile && pnpm exec playwright install chromium
docker compose up --build -d
node tests/measure-wire-bytes.ts [--url http://127.0.0.1:8088]
    [--now ISO_INSTANT] [--history YYYY-MM-DD] [--json]

Use a production HTTP/1.1 build. --now sets the initial browser time only;
the backend still uses its real clock. --history defaults to the previous Warsaw day.
Measures application HTTP/1.1 bytes. Other origins use browser-reported transfer and
estimated request sizes; there is no TCP/TLS or backend upstream accounting.
gzip6/br5 are comparison body sizes computed offline, not negotiated transfers.
browserStatus can be 200 after a network 304; byte counts reflect the transfer.`);
} else {
  await measure();
}

async function measure() {
  const url = new URL(values.url);
  if (url.protocol !== "http:") throw new Error("Use a production HTTP/1.1 endpoint over HTTP.");
  const now = new Date(values.now);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(now);
  const history =
    values.history ?? new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(history) || history >= today || history < "2024-06-14") {
    throw new Error("Choose a historical dashboard date before the browser's Warsaw day.");
  }

  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const context = await browser.newContext({
      locale: "pl-PL",
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    await page.clock.install({ time: now });
    const errors: string[] = [];
    const requests = new Map<Request, string>();
    const measurements: Promise<Awaited<ReturnType<typeof measureResource>> | null>[] = [];
    let phase = "cold";
    context.on("request", (request) => {
      if (/^https?:/.test(request.url())) requests.set(request, phase);
    });
    context.on("requestfailed", (request) => {
      if (requests.has(request)) errors.push(`${request.failure()?.errorText} ${request.url()}`);
    });
    context.on("requestfinished", (request) => {
      const requestPhase = requests.get(request);
      if (requestPhase !== undefined) {
        measurements.push(
          measureResource(request, requestPhase, url.origin).catch((error: unknown) => {
            errors.push(`${request.url()}: ${String(error)}`);
            return null;
          }),
        );
      }
    });
    page.on("pageerror", (error) => errors.push(error.message));

    const day = (date: string) =>
      page.waitForResponse(
        (response) => {
          const resource = new URL(response.url());
          return resource.pathname === "/api/v1/day" && resource.searchParams.get("date") === date;
        },
        { timeout: 65_000 },
      );
    const slider = page.getByRole("slider", { name: "Wybierz kwadrans" });
    const refresh = page.locator('button[data-command="day.refresh"][aria-disabled="false"]');
    const pollState = z.object({
      sources: z.array(z.object({ revalidating: z.boolean().optional() })),
    });
    async function waitForDay(response: Response) {
      if (!response.ok()) throw new Error(`${response.status()} ${response.url()}`);
      const data = pollState.parse(await response.json());
      await slider.waitFor({ timeout: 20_000 });
      await refresh.waitFor();
      return data.sources.some((source) => source.revalidating);
    }

    const [initialDay] = await Promise.all([day(today), page.goto(url.href)]);
    let revalidating = await waitForDay(initialDay);

    phase = "controls";
    await slider.press("ArrowLeft");
    await page.getByRole("button", { name: "G11 · jedna strefa", exact: true }).click();
    await page.getByRole("navigation").getByRole("button", { name: "Dane i metodologia" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Pobierz CSV" }).click(),
    ]);
    if (await download.failure()) throw new Error("CSV export failed.");

    for (let attempt = 0; revalidating && attempt < 8; attempt++) {
      phase = "pending poll";
      const [pending] = await Promise.all([day(today), page.clock.fastForward(5_000)]);
      revalidating = await waitForDay(pending);
    }
    if (revalidating) throw new Error("Sources did not settle after eight pending polls.");

    phase = "regular poll";
    const [poll] = await Promise.all([day(today), page.clock.fastForward(300_000)]);
    await waitForDay(poll);

    phase = "history";
    const [historical] = await Promise.all([
      day(history),
      page.getByLabel("Dzień danych").fill(history),
    ]);
    await waitForDay(historical);

    phase = "return today";
    const [returnToday] = await Promise.all([
      day(today),
      page.getByRole("button", { name: "Dzisiaj", exact: true }).click(),
    ]);
    await waitForDay(returnToday);

    phase = "manual refresh";
    const [refreshed] = await Promise.all([day(today), refresh.click()]);
    await waitForDay(refreshed);

    await page.waitForLoadState("networkidle");
    const resources = await Promise.all(measurements);
    if (errors.length || resources.length !== requests.size) {
      throw new Error(
        `Incomplete profile: ${resources.length}/${requests.size} requests. ${errors.join("; ")}`,
      );
    }
    const totals = Object.fromEntries(
      (["raw", "body", "sent", "received", "total"] as const).map((key) => [
        key,
        resources.reduce((sum, row) => sum + (row?.[key] ?? 0), 0),
      ]),
    );
    const session = { url: url.href, now: now.toISOString(), today, history };
    if (values.json) console.log(JSON.stringify({ session, totals, resources }, null, 2));
    else {
      console.log(session);
      console.table(resources);
      console.log("Total browser HTTP bytes:", totals);
    }
  } finally {
    await browser.close();
  }
}

async function measureResource(request: Request, phase: string, origin: string) {
  const response = await request.response();
  if (!response) throw new Error("Missing HTTP response.");
  const headers = await response.allHeaders();
  const sizes = await request.sizes();
  const body = await response.body();
  const cached = sizes.responseBodySize < 0;
  const url = new URL(request.url());
  const sameOrigin = url.origin === origin;
  const requestHeaders = await request.headersArray();
  const http1HeaderBytes = Buffer.byteLength(
    `${request.method()} ${url.pathname}${url.search} HTTP/1.1\r\n` +
      requestHeaders.map(({ name, value }) => `${name}: ${value}\r\n`).join("") +
      "\r\n",
  );
  const sent = cached
    ? 0
    : sizes.requestBodySize + (sameOrigin ? http1HeaderBytes : sizes.requestHeadersSize);
  const received = cached ? 0 : sizes.responseHeadersSize + sizes.responseBodySize;
  const encoding = headers["content-encoding"] ?? "identity";
  const encoded = cached
    ? 0
    : sameOrigin
      ? sizes.responseBodySize
      : encoding === "identity"
        ? body.length
        : Number(headers["content-length"]) || sizes.responseBodySize;
  return {
    phase,
    resource: `${url.pathname}${url.search}`,
    origin: url.origin,
    browserStatus: response.status(),
    encoding,
    cache: headers["cache-control"] ?? "—",
    vary: headers["vary"] ?? "—",
    etag: headers["etag"] ?? "—",
    accounting: sameOrigin ? "HTTP/1.1" : "browser estimate",
    raw: body.length,
    body: encoded,
    sent,
    received,
    total: sent + received,
    gzip6: gzipSync(body).length,
    br5: brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length,
  };
}
