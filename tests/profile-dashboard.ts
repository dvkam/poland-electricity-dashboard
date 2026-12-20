import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";
import type { CDPSession, Page, Request } from "@playwright/test";
import { z } from "zod/mini";

const nullableNumber = z.nullable(z.number());
const timestamp = z.iso.datetime({ offset: true });
const borderCodes = ["DE", "CZ", "SK", "UA", "LT", "SE"] as const;
const daySchema = z.object({
  schemaVersion: z.literal(1),
  date: z.string(),
  timezone: z.literal("Europe/Warsaw"),
  generatedAt: timestamp,
  sources: z.array(
    z.object({
      id: z.enum(["generation", "flows", "prices", "guidance"]),
      name: z.string(),
      url: z.url(),
      endpoint: z.url(),
      note: z.string(),
      fetchedAt: z.nullable(timestamp),
      providerGeneratedAt: z.optional(z.nullable(timestamp)),
      cached: z.boolean(),
      revalidating: z.optional(z.boolean()),
      error: z.nullable(z.string()),
    }),
  ),
  points: z
    .array(
      z.object({
        start: timestamp,
        end: timestamp,
        generationStart: z.nullable(timestamp),
        generationEnd: z.nullable(timestamp),
        generation: z.object({
          coal: nullableNumber,
          lignite: nullableNumber,
          gas: nullableNumber,
          wind: nullableNumber,
          solar: nullableNumber,
          hydro: nullableNumber,
          biomass: nullableNumber,
          storage: nullableNumber,
          other: nullableNumber,
        }),
        generationMw: nullableNumber,
        demandMw: nullableNumber,
        renewablePercent: nullableNumber,
        pumpingMw: nullableNumber,
        netImportMw: nullableNumber,
        flows: z.array(
          z.object({
            country: z.enum(borderCodes),
            from: z.string(),
            to: z.string(),
            mw: nullableNumber,
            signedImportMw: nullableNumber,
            importMw: z.optional(nullableNumber),
            exportMw: z.optional(nullableNumber),
            importPublishedAt: z.optional(z.nullable(timestamp)),
            exportPublishedAt: z.optional(z.nullable(timestamp)),
            kind: z.literal("physical"),
            publishedAt: z.nullable(timestamp),
          }),
        ),
        rcePlnMwh: nullableNumber,
        pricePublishedAt: z.nullable(timestamp),
        guidance: z.nullable(z.int().check(z.gte(0), z.lte(3))),
        guidancePublishedAt: z.nullable(timestamp),
      }),
    )
    .check(z.minLength(92), z.maxLength(100)),
});

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://127.0.0.1:8088" },
    date: { type: "string", default: "2026-10-25" },
    history: { type: "string", default: "2026-11-17" },
    traceDir: { type: "string" },
    runs: { type: "string", default: "5" },
    apiRuns: { type: "string", default: "20" },
    json: { type: "boolean" },
    help: { type: "boolean" },
  },
});

if (values.help) {
  console.log(`node tests/profile-dashboard.ts [--url http://127.0.0.1:8088]
    [--date 2026-10-25] [--history 2026-11-17] [--runs 5] [--apiRuns 20]
    [--traceDir /tmp/traces] [--json]`);
  process.exit(0);
}

type ProfileConfig = {
  name: string;
  viewport: { width: number; height: number };
  deviceScaleFactor: number;
  isMobile: boolean;
  hasTouch: boolean;
  cpuThrottleRate: number;
  network: {
    offline: boolean;
    latency: number;
    downloadThroughput: number;
    uploadThroughput: number;
  } | null;
};

const profiles: ProfileConfig[] = [
  {
    name: "desktop-unthrottled",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    cpuThrottleRate: 1,
    network: null,
  },
  {
    name: "mobile-unthrottled",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    cpuThrottleRate: 1,
    network: null,
  },
  {
    name: "mobile-throttled-4x-slow4g",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    cpuThrottleRate: 4,
    network: {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    },
  },
];

function percentile(samples: number[], p: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number((sorted[index] ?? 0).toFixed(2));
}

function summarizeSamples(samples: number[]) {
  return {
    n: samples.length,
    p50: percentile(samples, 50),
    p95: percentile(samples, 95),
    min: Number(Math.min(...samples).toFixed(2)),
    max: Number(Math.max(...samples).toFixed(2)),
  };
}

async function measureApiWarm(baseUrl: string, dates: string[], count: number) {
  const results: Record<
    string,
    {
      quarters: number;
      failures: number;
      rawBytes: number;
      gzipBytes: number;
      br5Bytes: number;
      identityMs: ReturnType<typeof summarizeSamples>;
      gzipMs: ReturnType<typeof summarizeSamples>;
      jsonParseMs: ReturnType<typeof summarizeSamples>;
      zodParseMs: ReturnType<typeof summarizeSamples>;
    }
  > = {};

  for (const date of dates) {
    const endpoint = `${baseUrl}/api/v1/day?date=${date}`;
    const warmup = await fetch(endpoint, { headers: { "Accept-Encoding": "gzip" } });
    if (!warmup.ok) throw new Error(`Warmup failed for ${date}: ${warmup.status}`);
    const text = await warmup.text();
    const rawBuf = Buffer.from(text, "utf8");
    const gzipBuf = gzipSync(rawBuf, { level: 5 });
    const br5Buf = brotliCompressSync(rawBuf, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
    });

    const parsedJson: unknown = JSON.parse(text);
    const parsedDay = daySchema.parse(parsedJson);

    let failures = 0;
    const identitySamples: number[] = [];
    const gzipSamples: number[] = [];
    const jsonParseSamples: number[] = [];
    const zodParseSamples: number[] = [];

    for (let i = 0; i < count; i++) {
      const t0 = performance.now();
      const resId = await fetch(endpoint, { headers: { "Accept-Encoding": "identity" } });
      const bodyId = await resId.text();
      const t1 = performance.now();
      if (!resId.ok || bodyId.length !== text.length) failures++;
      else identitySamples.push(t1 - t0);

      const t2 = performance.now();
      const resGz = await fetch(endpoint, { headers: { "Accept-Encoding": "gzip" } });
      const bodyGz = await resGz.text();
      const t3 = performance.now();
      if (!resGz.ok || bodyGz.length !== text.length) failures++;
      else gzipSamples.push(t3 - t2);

      const tp0 = performance.now();
      const obj: unknown = JSON.parse(bodyGz);
      const tp1 = performance.now();
      const zRes = daySchema.safeParse(obj);
      const tp2 = performance.now();
      if (!zRes.success || zRes.data.points.length !== parsedDay.points.length) failures++;
      else {
        jsonParseSamples.push(tp1 - tp0);
        zodParseSamples.push(tp2 - tp1);
      }
    }

    results[date] = {
      quarters: parsedDay.points.length,
      failures,
      rawBytes: rawBuf.length,
      gzipBytes: gzipBuf.length,
      br5Bytes: br5Buf.length,
      identityMs: summarizeSamples(identitySamples),
      gzipMs: summarizeSamples(gzipSamples),
      jsonParseMs: summarizeSamples(jsonParseSamples),
      zodParseMs: summarizeSamples(zodParseSamples),
    };
  }
  return results;
}

type NavSample = {
  fcpMs: number;
  visibleReadingMs: number;
  apiStartMs: number;
  apiTtfbMs: number;
  apiTransferMs: number;
  apiEndMs: number;
  jsonParseMs: number;
  postApiToPaintMs: number;
  svgNodeCount: number;
  domNodeCount: number;
  transfers: Record<
    string,
    { count: number; rawBytes: number; encodedBytes: number; transferBytes: number }
  >;
};

async function attachTimingProbe(page: Page) {
  await page.addInitScript(() => {
    type ProbeState = {
      apiStartMs: number;
      apiResponseMs: number;
      apiJsonStartMs: number;
      apiJsonEndMs: number;
      visibleReadingMs: number;
    };
    const state: ProbeState = {
      apiStartMs: 0,
      apiResponseMs: 0,
      apiJsonStartMs: 0,
      apiJsonEndMs: 0,
      visibleReadingMs: 0,
    };
    (window as unknown as { __perfProbe: ProbeState }).__perfProbe = state;

    const origFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url.includes("/api/v1/day")) return origFetch(input, init);
      state.apiStartMs = performance.now();
      const response = await origFetch(input, init);
      state.apiResponseMs = performance.now();
      const origJson = response.json.bind(response);
      response.json = async () => {
        state.apiJsonStartMs = performance.now();
        const data: unknown = await origJson();
        state.apiJsonEndMs = performance.now();
        return data;
      };
      return response;
    };
  });
}

function classifyTransfer(url: string, contentType: string): string {
  const parsed = new URL(url);
  if (parsed.pathname === "/" || contentType.includes("text/html")) return "html";
  if (parsed.pathname.startsWith("/api/")) return "api";
  if (parsed.hostname.includes("fonts.googleapis.com")) return "fonts-css";
  if (parsed.hostname.includes("fonts.gstatic.com") || parsed.pathname.endsWith(".woff2"))
    return "fonts-woff2";
  if (parsed.pathname.endsWith(".svg") || contentType.includes("image/svg")) return "svg";
  if (parsed.pathname.endsWith(".css") || contentType.includes("text/css")) return "css";
  if (parsed.pathname.endsWith(".js") || contentType.includes("javascript")) return "js";
  return "other";
}

async function runNavigation(page: Page, targetUrl: string): Promise<NavSample> {
  const transfers: NavSample["transfers"] = {};
  const pending: Promise<void>[] = [];

  const onFinished = (request: Request) => {
    pending.push(
      (async () => {
        const response = await request.response();
        if (!response) return;
        const headers = await response.allHeaders();
        const sizes = await request.sizes();
        let rawBytes = 0;
        try {
          rawBytes = (await response.body()).length;
        } catch {
          rawBytes = Math.max(0, sizes.responseBodySize);
        }
        const kind = classifyTransfer(request.url(), headers["content-type"] ?? "");
        const bucket = transfers[kind] ?? {
          count: 0,
          rawBytes: 0,
          encodedBytes: 0,
          transferBytes: 0,
        };
        bucket.count += 1;
        bucket.rawBytes += rawBytes;
        bucket.encodedBytes += Math.max(0, sizes.responseBodySize);
        bucket.transferBytes += Math.max(0, sizes.responseHeadersSize + sizes.responseBodySize);
        transfers[kind] = bucket;
      })(),
    );
  };
  page.on("requestfinished", onFinished);

  await page.goto(targetUrl, { waitUntil: "domcontentloaded" });
  await page.locator("#timeline-slider").waitFor({ timeout: 30_000 });
  const visibleReadingMs = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())));
      }),
  );
  await page.waitForLoadState("networkidle");
  await Promise.all(pending);
  page.off("requestfinished", onFinished);

  const metrics = await page.evaluate(() => {
    const paint = performance.getEntriesByName("first-contentful-paint")[0];
    const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const apiEntry = resources.find((entry) => entry.name.includes("/api/v1/day"));
    const probe = (
      window as unknown as {
        __perfProbe: {
          apiStartMs: number;
          apiResponseMs: number;
          apiJsonStartMs: number;
          apiJsonEndMs: number;
        };
      }
    ).__perfProbe;
    return {
      fcpMs: paint ? paint.startTime : 0,
      apiStartMs: apiEntry ? apiEntry.startTime : probe.apiStartMs,
      apiTtfbMs: apiEntry ? apiEntry.responseStart - apiEntry.requestStart : 0,
      apiTransferMs: apiEntry ? apiEntry.responseEnd - apiEntry.responseStart : 0,
      apiEndMs: apiEntry ? apiEntry.responseEnd : probe.apiResponseMs,
      jsonParseMs: Math.max(0, probe.apiJsonEndMs - probe.apiJsonStartMs),
      svgNodeCount: document.querySelectorAll("svg *").length,
      domNodeCount: document.querySelectorAll("*").length,
    };
  });

  return {
    ...metrics,
    visibleReadingMs: Number(visibleReadingMs.toFixed(2)),
    postApiToPaintMs: Number(Math.max(0, visibleReadingMs - metrics.apiEndMs).toFixed(2)),
    transfers,
  };
}

async function runInteractions(
  page: Page,
  historyDate: string,
  cdp: CDPSession,
  tracePath?: string,
) {
  if (tracePath) {
    await cdp.send("Tracing.start", {
      categories:
        "devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,loading",
      transferMode: "ReturnAsStream",
    });
  }

  // 1. Keyboard selection (10 steps)
  const slider = page.locator("#timeline-slider");
  await slider.focus();
  const keyboardSteps: number[] = [];
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    await page.keyboard.press("ArrowLeft");
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    keyboardSteps.push(performance.now() - t0);
  }

  // 2. Drag selection across 20 steps on slider
  const box = await slider.boundingBox();
  if (!box) throw new Error("Missing slider bounding box");
  const dragSteps: number[] = [];
  const startX = box.x + box.width * 0.2;
  const endX = box.x + box.width * 0.8;
  const y = box.y + box.height / 2;
  const dragStart = performance.now();
  await page.mouse.move(startX, y);
  await page.mouse.down();
  for (let step = 1; step <= 20; step++) {
    const s0 = performance.now();
    const x = startX + ((endX - startX) * step) / 20;
    await page.mouse.move(x, y);
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    dragSteps.push(performance.now() - s0);
  }
  await page.mouse.up();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  const dragTotalMs = performance.now() - dragStart;

  // 3. Open Evidence panel
  const evStart = performance.now();
  await page.getByRole("navigation").getByRole("button", { name: "Dane i metodologia" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  const evidenceOpenMs = performance.now() - evStart;
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  // 4. Measure CSV export + metadata overhead
  const csvStart = performance.now();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Pobierz CSV" }).click(),
  ]);
  const csvPath = await download.path();
  const csvExportMs = performance.now() - csvStart;
  let csvBytes = 0;
  let csvMetadataBytes = 0;
  if (csvPath) {
    const csvText = readFileSync(csvPath, "utf8");
    csvBytes = Buffer.byteLength(csvText, "utf8");
    const lines = csvText.trimEnd().split("\r\n");
    const headerCols = (lines[0] ?? "").split(",");
    const metaIdx = headerCols.indexOf("generation_provider_generated_at_utc");
    if (metaIdx >= 0) {
      for (const line of lines) {
        const cols = line.split(",");
        csvMetadataBytes += Buffer.byteLength(cols.slice(metaIdx).join(","), "utf8") + 1;
      }
    }
  }

  // 5. Load historical date
  const histStart = performance.now();
  const histResponse = page.waitForResponse(
    (res) => res.url().includes(`/api/v1/day?date=${historyDate}`),
    { timeout: 30_000 },
  );
  await page.getByLabel("Dzień danych").fill(historyDate);
  await histResponse;
  await page.locator("#timeline-slider").waitFor({ timeout: 20_000 });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const historyLoadMs = performance.now() - histStart;

  if (tracePath) {
    const streamHandle = await new Promise<string>((resolve) => {
      cdp.once("Tracing.tracingComplete", (event) => resolve(event.stream ?? ""));
      void cdp.send("Tracing.end");
    });
    const chunks: string[] = [];
    while (streamHandle) {
      const part = await cdp.send("IO.read", { handle: streamHandle });
      chunks.push(part.data);
      if (part.eof) break;
    }
    if (streamHandle) await cdp.send("IO.close", { handle: streamHandle });
    writeFileSync(tracePath, chunks.join(""));
  }

  return {
    keyboardStepMs: summarizeSamples(keyboardSteps),
    dragStepMs: summarizeSamples(dragSteps),
    dragTotalMs: Number(dragTotalMs.toFixed(2)),
    evidenceOpenMs: Number(evidenceOpenMs.toFixed(2)),
    csvExportMs: Number(csvExportMs.toFixed(2)),
    csvBytes,
    csvMetadataBytes,
    csvMetadataSharePct:
      csvBytes > 0 ? Number(((csvMetadataBytes / csvBytes) * 100).toFixed(1)) : 0,
    historyLoadMs: Number(historyLoadMs.toFixed(2)),
  };
}

async function main() {
  const baseUrl = values.url.replace(/\/$/, "");
  const runs = Number(values.runs);
  const apiRuns = Number(values.apiRuns);
  if (values.traceDir) mkdirSync(values.traceDir, { recursive: true });

  const apiSummary = await measureApiWarm(
    baseUrl,
    ["2026-03-29", "2026-11-17", "2026-10-25"],
    apiRuns,
  );

  const browser = await chromium.launch({ channel: "chromium" });
  const browserSummary: Record<string, unknown> = {};

  try {
    for (const profile of profiles) {
      const navSamples: NavSample[] = [];
      let interactionSample: Awaited<ReturnType<typeof runInteractions>> | null = null;

      for (let i = 0; i < runs; i++) {
        const context = await browser.newContext({
          viewport: profile.viewport,
          deviceScaleFactor: profile.deviceScaleFactor,
          isMobile: profile.isMobile,
          hasTouch: profile.hasTouch,
        });
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        if (profile.cpuThrottleRate > 1) {
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpuThrottleRate });
        }
        if (profile.network) {
          await cdp.send("Network.enable");
          await cdp.send("Network.emulateNetworkConditions", profile.network);
        }
        await attachTimingProbe(page);

        const nav = await runNavigation(page, `${baseUrl}/?date=${values.date}`);
        navSamples.push(nav);

        if (i === runs - 1) {
          const tracePath = values.traceDir
            ? `${values.traceDir}/${profile.name}-trace.json`
            : undefined;
          interactionSample = await runInteractions(page, values.history, cdp, tracePath);
        }
        await context.close();
      }

      browserSummary[profile.name] = {
        runs,
        fcpMs: summarizeSamples(navSamples.map((s) => s.fcpMs)),
        visibleReadingMs: summarizeSamples(navSamples.map((s) => s.visibleReadingMs)),
        apiStartMs: summarizeSamples(navSamples.map((s) => s.apiStartMs)),
        apiTtfbMs: summarizeSamples(navSamples.map((s) => s.apiTtfbMs)),
        apiTransferMs: summarizeSamples(navSamples.map((s) => s.apiTransferMs)),
        apiEndMs: summarizeSamples(navSamples.map((s) => s.apiEndMs)),
        jsonParseMs: summarizeSamples(navSamples.map((s) => s.jsonParseMs)),
        postApiToPaintMs: summarizeSamples(navSamples.map((s) => s.postApiToPaintMs)),
        svgNodeCount: navSamples[0]?.svgNodeCount ?? 0,
        domNodeCount: navSamples[0]?.domNodeCount ?? 0,
        transfers: navSamples[0]?.transfers ?? {},
        interactions: interactionSample,
      };
    }
  } finally {
    await browser.close();
  }

  const output = {
    url: baseUrl,
    date: values.date,
    history: values.history,
    apiWarm: apiSummary,
    browser: browserSummary,
  };

  if (values.json) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log(JSON.stringify(output, null, 2));
  }
}

await main();
