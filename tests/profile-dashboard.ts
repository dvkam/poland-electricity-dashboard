import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";
import type { Browser, CDPSession, Page, Request } from "@playwright/test";
import { daySchema } from "../src/data.ts";

function parseDay(text: string, date: string) {
  const day = daySchema.parse(JSON.parse(text));
  if (day.date !== date || day.sources.length !== 4)
    throw new Error(`Incomplete or mismatched response for ${date}`);
  return day;
}

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://127.0.0.1:8088" },
    compareUrl: { type: "string" },
    date: { type: "string", default: "2026-10-25" },
    history: { type: "string", default: "2026-11-17" },
    traceDir: { type: "string" },
    runs: { type: "string", default: "5" },
    batches: { type: "string", default: "5" },
    apiRuns: { type: "string", default: "20" },
    apiStages: { type: "boolean" },
    json: { type: "boolean" },
    help: { type: "boolean" },
  },
});

if (values.help) {
  console.log(`node tests/profile-dashboard.ts [--url http://127.0.0.1:8088]
    [--compareUrl http://127.0.0.1:8089] [--batches 5]
    [--date 2026-10-25] [--history 2026-11-17] [--runs 5] [--apiRuns 20]
    [--apiStages] [--traceDir /tmp/traces] [--json]
--apiStages runs a separate, disposable API container using the running
Compose API image. It contacts live feeds directly, without the web proxy.`);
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
    p90: percentile(samples, 90),
    p95: percentile(samples, 95),
    p99: percentile(samples, 99),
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
      sourceErrors: number;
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
    // The first fetch may populate the disk cache and return cached=false.
    parseDay(await warmup.text(), date);
    const reference = await fetch(endpoint, { headers: { "Accept-Encoding": "gzip" } });
    if (!reference.ok) throw new Error(`Reference failed for ${date}: ${reference.status}`);
    const text = await reference.text();
    const rawBuf = Buffer.from(text, "utf8");
    const gzipBuf = gzipSync(rawBuf, { level: 5 });
    const br5Buf = brotliCompressSync(rawBuf, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
    });

    const parsedDay = parseDay(text, date);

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
      if (!resId.ok || bodyId !== text) failures++;
      else identitySamples.push(t1 - t0);

      const t2 = performance.now();
      const resGz = await fetch(endpoint, { headers: { "Accept-Encoding": "gzip" } });
      const bodyGz = await resGz.text();
      const t3 = performance.now();
      if (!resGz.ok || bodyGz !== text) failures++;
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
      sourceErrors: parsedDay.sources.filter((s) => s.error !== null).length,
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
  await slider.press("End");
  const keyboardSteps: number[] = [];
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    await page.keyboard.press("ArrowLeft");
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    keyboardSteps.push(performance.now() - t0);
    const state = await page.evaluate(() => window.dashboard.getState());
    if (state.selectedInterval !== state.intervalCount - i - 2)
      throw new Error("Keyboard selection did not advance");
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
  if (!(await histResponse).ok()) throw new Error("Historical request failed");
  await page.waitForFunction((date) => {
    const state = window.dashboard.getState();
    return state.date === date && !state.loading && !state.error && state.intervalCount > 0;
  }, historyDate);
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
    keyboardSteps,
    dragSteps,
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

type InteractionSample = Awaited<ReturnType<typeof runInteractions>>;

async function waitApiHealthy(baseUrl: string) {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry until container is ready
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`API at ${baseUrl} did not become healthy`);
}

async function measureApiStages(dates: string[]) {
  // Only inspect the existing service. Docker assigns a new container ID,
  // writable layer and loopback port, with no inherited mounts or volumes.
  const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();
  const image = docker("compose", "images", "-q", "api");
  if (!image || image.includes("\n")) throw new Error("Start one Compose API service first");
  const id = docker("run", "-d", "--pull=never", "-p", "127.0.0.1::8080", image);
  try {
    const ready = async () => {
      const url = "http://" + docker("port", id, "8080/tcp");
      await waitApiHealthy(url);
      return url;
    };
    const restart = () => {
      docker("restart", id);
      return ready();
    };
    const ageCache = () => {
      // Only age the active files for the benchmark days in this disposable container.
      const paths = dates.flatMap((date) =>
        ["generation-v2", "prices", "guidance", "flows"].map(
          (feed) => `/data/${feed}-${date}.json`,
        ),
      );
      docker(
        "exec",
        id,
        "sed",
        "-i",
        "-E",
        's/"fetchedAt":[0-9.]+/"fetchedAt":1/;s/"retrievedAt":"[^"]*"/"retrievedAt":"1970-01-01T00:00:01Z"/',
        ...paths,
      );
    };
    return await collectStages(await ready(), dates, restart, ageCache);
  } finally {
    docker("rm", "-f", "-v", id);
  }
}

async function collectStages(
  baseUrl: string,
  dates: string[],
  restart: () => Promise<string>,
  ageCache: () => void,
) {
  const coldFetch: Record<string, { ms: number; quarters: number; errors: number }> = {};
  const diskAssembly: Record<string, { ms: number; quarters: number; errors: number }> = {};
  const staleRefresh: Record<
    string,
    { initialMs: number; revalidatingCount: number; settleMs: number | null; errors: number }
  > = {};

  // The new instance has no disk cache.
  for (const date of dates) {
    const t0 = performance.now();
    const res = await fetch(`${baseUrl}/api/v1/day?date=${date}`, {
      headers: { "Accept-Encoding": "gzip" },
    });
    const text = await res.text();
    const ms = Number((performance.now() - t0).toFixed(2));
    const parsed = parseDay(text, date);
    coldFetch[date] = {
      ms,
      quarters: parsed.points.length,
      errors: parsed.sources.filter((s) => s.error !== null).length,
    };
  }

  // 2. Disk-backed cold assembly: restart api while preserving /data
  baseUrl = await restart();
  for (const date of dates) {
    const t0 = performance.now();
    const res = await fetch(`${baseUrl}/api/v1/day?date=${date}`, {
      headers: { "Accept-Encoding": "gzip" },
    });
    const text = await res.text();
    const ms = Number((performance.now() - t0).toFixed(2));
    const parsed = parseDay(text, date);
    diskAssembly[date] = {
      ms,
      quarters: parsed.points.length,
      errors: parsed.sources.filter((s) => s.error !== null).length,
    };
  }

  const incomplete = dates.filter((date) => coldFetch[date]!.errors || diskAssembly[date]!.errors);
  if (incomplete.length) {
    return {
      coldFetch,
      diskAssembly,
      staleRefresh,
      skippedStale: `Missing feeds for ${incomplete.join(", ")}`,
    };
  }
  ageCache();
  baseUrl = await restart();
  for (const date of dates) {
    const t0 = performance.now();
    const firstRes = await fetch(`${baseUrl}/api/v1/day?date=${date}`, {
      headers: { "Accept-Encoding": "gzip" },
    });
    const firstParsed = parseDay(await firstRes.text(), date);
    const initialMs = Number((performance.now() - t0).toFixed(2));
    const revalidatingCount = firstParsed.sources.filter((s) => s.revalidating === true).length;

    let errors = firstParsed.sources.filter((s) => s.error !== null).length;
    let settled = revalidatingCount === 0;
    let settleMs: number | null = null;
    const deadline = performance.now() + 45_000;
    while (!settled && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const pollRes = await fetch(`${baseUrl}/api/v1/day?date=${date}`, {
        headers: { "Accept-Encoding": "gzip" },
      });
      const pollParsed = parseDay(await pollRes.text(), date);
      if (pollParsed.sources.every((s) => s.revalidating !== true)) {
        errors = pollParsed.sources.filter((s) => s.error !== null).length;
        settled = true;
        settleMs = Number((performance.now() - t0).toFixed(2));
      }
    }
    staleRefresh[date] = { initialMs, revalidatingCount, settleMs, errors };
  }

  return { coldFetch, diskAssembly, staleRefresh };
}

function summarizeProfileSamples(navSamples: NavSample[], interactionSamples: InteractionSample[]) {
  return {
    runs: navSamples.length,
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
    interactions: {
      runs: interactionSamples.length,
      keyboardStepMs: summarizeSamples(interactionSamples.flatMap((s) => s.keyboardSteps)),
      dragStepMs: summarizeSamples(interactionSamples.flatMap((s) => s.dragSteps)),
      dragTotalMs: summarizeSamples(interactionSamples.map((s) => s.dragTotalMs)),
      evidenceOpenMs: summarizeSamples(interactionSamples.map((s) => s.evidenceOpenMs)),
      csvExportMs: summarizeSamples(interactionSamples.map((s) => s.csvExportMs)),
      csvBytes: interactionSamples[0]?.csvBytes ?? 0,
      csvMetadataBytes: interactionSamples[0]?.csvMetadataBytes ?? 0,
      csvMetadataSharePct: interactionSamples[0]?.csvMetadataSharePct ?? 0,
      historyLoadMs: summarizeSamples(interactionSamples.map((s) => s.historyLoadMs)),
    },
  };
}

async function collectProfilePass(
  browser: Browser,
  baseUrl: string,
  profile: ProfileConfig,
  runs: number,
  tracePrefix?: string,
) {
  const navSamples: NavSample[] = [];
  const interactionSamples: InteractionSample[] = [];

  for (let i = 0; i < runs; i++) {
    const context = await browser.newContext({
      locale: "pl-PL",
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

    const tracePath =
      tracePrefix && i === runs - 1 ? `${tracePrefix}-${profile.name}-trace.json` : undefined;
    const interaction = await runInteractions(page, values.history, cdp, tracePath);
    interactionSamples.push(interaction);
    await context.close();
  }

  return { navSamples, interactionSamples };
}

async function main() {
  const baseUrl = values.url.replace(/\/$/, "");
  const compareUrl = values.compareUrl?.replace(/\/$/, "");
  const runs = Number(values.runs);
  const batches = Number(values.batches);
  const apiRuns = Number(values.apiRuns);
  const apiDates = ["2026-03-29", "2026-11-17", "2026-10-25"];
  if (values.traceDir) mkdirSync(values.traceDir, { recursive: true });

  const apiStages = values.apiStages ? await measureApiStages(apiDates) : undefined;
  const apiSummary = await measureApiWarm(baseUrl, apiDates, apiRuns);

  const browser = await chromium.launch({ channel: "chromium" });
  try {
    if (compareUrl) {
      const collected: Record<
        "baseline" | "after",
        Record<string, { nav: NavSample[]; interactions: InteractionSample[] }>
      > = { baseline: {}, after: {} };
      for (const profile of profiles) {
        collected.baseline[profile.name] = { nav: [], interactions: [] };
        collected.after[profile.name] = { nav: [], interactions: [] };
      }

      for (let b = 0; b < batches; b++) {
        const targets = [
          ["baseline", compareUrl],
          ["after", baseUrl],
        ] as const;
        for (const [label, targetUrl] of b % 2 === 0 ? targets : targets.toReversed()) {
          for (const profile of profiles) {
            const tracePrefix =
              values.traceDir && b === 0 ? `${values.traceDir}/${label}` : undefined;
            const pass = await collectProfilePass(browser, targetUrl, profile, runs, tracePrefix);
            collected[label][profile.name]!.nav.push(...pass.navSamples);
            collected[label][profile.name]!.interactions.push(...pass.interactionSamples);
          }
        }
      }

      const comparison: Record<string, unknown> = {};
      for (const profile of profiles) {
        comparison[profile.name] = {
          batches,
          runsPerBatch: runs,
          baseline: summarizeProfileSamples(
            collected.baseline[profile.name]!.nav,
            collected.baseline[profile.name]!.interactions,
          ),
          after: summarizeProfileSamples(
            collected.after[profile.name]!.nav,
            collected.after[profile.name]!.interactions,
          ),
        };
      }

      console.log(
        JSON.stringify(
          {
            baselineUrl: compareUrl,
            afterUrl: baseUrl,
            date: values.date,
            history: values.history,
            ...(apiStages ? { apiStages } : {}),
            apiWarm: apiSummary,
            comparison,
          },
          null,
          2,
        ),
      );
      return;
    }

    const browserSummary: Record<string, unknown> = {};
    for (const profile of profiles) {
      const pass = await collectProfilePass(
        browser,
        baseUrl,
        profile,
        runs,
        values.traceDir ? `${values.traceDir}/profile` : undefined,
      );
      browserSummary[profile.name] = summarizeProfileSamples(
        pass.navSamples,
        pass.interactionSamples,
      );
    }

    console.log(
      JSON.stringify(
        {
          url: baseUrl,
          date: values.date,
          history: values.history,
          ...(apiStages ? { apiStages } : {}),
          apiWarm: apiSummary,
          browser: browserSummary,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
}

await main();
