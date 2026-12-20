/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fixtureDay } from "../tests/fixtures";
import type { CommandLinkProps } from "./CommandLink";
import type { DisclosureProps } from "./Disclosure";
import type { EvidenceProps } from "./Evidence";
import type { StatProps } from "./Stat";
import { initialView } from "./commands";
import type { Dispatch, EvidenceRequest } from "./commands";
import {
  flowDirection,
  fuelSharePercent,
  generationIntervalMinutes,
  guidanceHourInterval,
  mwToGw,
  observationStatus,
  priceBounds,
  sourceDeliveryStatus,
  timelineCeilingMw,
} from "./data";
import type { Source } from "./data";
import { coveredTime, summarize } from "./daySummary";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const oxlintBin = path.join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "oxlint.cmd" : "oxlint",
);

const noopDispatch: Dispatch = () => ({ ok: true });

describe("extracted domain calculation rules", () => {
  it("keeps missing readings distinct from numeric zero across conversions and shares", () => {
    expect(mwToGw(null)).toBeNull();
    expect(mwToGw(undefined)).toBeNull();
    expect(mwToGw(0)).toBe(0);
    expect(mwToGw(18_500)).toBe(18.5);

    expect(fuelSharePercent(null, 10_000)).toBeNull();
    expect(fuelSharePercent(0, 10_000)).toBe(0);
    expect(fuelSharePercent(500, 0)).toBeNull();
    expect(fuelSharePercent(500, null)).toBeNull();
    expect(fuelSharePercent(2_500, 10_000)).toBe(25);
  });

  it("classifies signed border flows into mutually exclusive directions", () => {
    expect(flowDirection(null)).toBe("missing");
    expect(flowDirection(undefined)).toBe("missing");
    expect(flowDirection(120)).toBe("import");
    expect(flowDirection(-45)).toBe("export");
    expect(flowDirection(0)).toBe("balanced");
  });

  it("computes price chart bounds and timeline ceiling with safe defaults", () => {
    const day = fixtureDay("2026-09-14");
    const emptyPoints = day.points.map((point) => ({
      ...point,
      rcePlnMwh: null,
      generationMw: null,
      demandMw: null,
    }));
    expect(priceBounds(emptyPoints)).toEqual({ min: null, max: null, low: 0, high: 100 });
    expect(timelineCeilingMw(emptyPoints)).toBe(10_000);

    const negativePoints = day.points.map((point, index) => ({
      ...point,
      rcePlnMwh: index === 0 ? -50 : index === 1 ? 420 : null,
      generationMw: index === 0 ? 21_200 : null,
      demandMw: index === 1 ? 26_100 : null,
    }));
    expect(priceBounds(negativePoints)).toEqual({ min: -50, max: 420, low: -50, high: 420 });
    expect(timelineCeilingMw(negativePoints)).toBe(30_000);
  });

  it("computes shared generation interval minutes and guidance hour boundaries", () => {
    const day = fixtureDay("2026-10-25");
    const point = day.points[0]!;
    expect(generationIntervalMinutes(point)).toBe(15);
    expect(
      generationIntervalMinutes({
        ...point,
        generationStart: point.start,
        generationEnd: day.points[3]!.end,
      }),
    ).toBe(60);
    expect(
      generationIntervalMinutes({ ...point, generationStart: null, generationEnd: null }),
    ).toBeNull();
    expect(guidanceHourInterval(point)).toEqual({
      start: "2026-10-24T22:00:00.000Z",
      end: "2026-10-24T23:00:00.000Z",
    });
  });

  it("classifies source delivery status and observation status with typed kinds", () => {
    const base: Source = {
      id: "generation",
      name: "Energy-Charts",
      url: "https://example.com",
      endpoint: "https://example.com/api",
      note: "note",
      fetchedAt: "2026-10-25T12:00:00Z",
      cached: false,
      error: null,
    };
    expect(sourceDeliveryStatus(base).kind).toBe("live");
    expect(sourceDeliveryStatus({ ...base, cached: true }).kind).toBe("cached");
    expect(sourceDeliveryStatus({ ...base, cached: true, error: "503" }).kind).toBe("stale-cache");
    expect(sourceDeliveryStatus({ ...base, fetchedAt: null }).kind).toBe("missing");
    expect(sourceDeliveryStatus({ ...base, revalidating: true }).kind).toBe("revalidating");

    const day = fixtureDay("2026-10-25");
    const first = day.points[0]!;
    expect(observationStatus(undefined, "2026-10-25", Date.parse(first.end)).kind).toBe("missing");
    expect(observationStatus(first, "2026-10-25", Date.parse(first.end) + 60_000).kind).toBe(
      "current",
    );
    expect(observationStatus(first, "2026-10-25", Date.parse(first.end) + 3_700_000).kind).toBe(
      "delayed",
    );
    expect(observationStatus(first, "2026-10-24", Date.parse(first.end) + 86_400_000).kind).toBe(
      "historical",
    );
  });

  it("summarizes day-level peaks, minima, coverage and formatted hours outside DailySummary", () => {
    const day = fixtureDay("2026-10-25");
    const summary = summarize(day.points, Date.parse("2026-10-25T23:55:00Z"));
    expect(summary.solarCount).toBe(100);
    expect(summary.priceCount).toBe(100);
    expect(summary.feeds).toHaveLength(4);
    expect(coveredTime(96, 96)).toBe("24 z 24 godz.");
    expect(coveredTime(100, 100)).toBe("25 z 25 godz.");
  });
});

describe("compile-time component contracts", () => {
  it("enforces mutually exclusive props and typed source IDs", () => {
    const validDisclosure: DisclosureProps = {
      id: "borders",
      variant: "border-readings",
      label: "Tabela przepływów",
      children: null,
      ui: initialView,
      dispatch: noopDispatch,
    };
    // @ts-expect-error borders id cannot use summary-coverage variant
    const wrongVariantPair: DisclosureProps = {
      id: "borders",
      variant: "summary-coverage",
      label: "Tabela przepływów",
      children: null,
      ui: initialView,
      dispatch: noopDispatch,
    };
    const unknownVariant: DisclosureProps = {
      id: "coverage",
      // @ts-expect-error unknown disclosure variant must fail typecheck
      variant: "tooltip",
      label: "Dostępność",
      children: null,
      ui: initialView,
      dispatch: noopDispatch,
    };

    const validEvidence: EvidenceProps["request"] = {
      mode: "source",
      source: "prices",
      origin: null,
    };
    // @ts-expect-error unknown source ID must fail typecheck
    const unknownSource: EvidenceRequest = { mode: "source", source: "unknown", origin: null };
    // @ts-expect-error general evidence mode cannot carry a source ID
    const mixedEvidence: EvidenceRequest = { mode: "general", source: "prices", origin: null };

    const validStat: StatProps = {
      title: "Cena",
      value: 0,
      digits: 2,
      unit: "zł/MWh",
      detail: "RCE",
      icon: null,
      source: "prices",
      onOpen: () => {},
    };
    // @ts-expect-error Stat must format numeric or null values, not pre-formatted strings
    const stringStat: StatProps = { ...validStat, value: "0,00" };
    // @ts-expect-error Stat must require a valid SourceId
    const unknownStatSource: StatProps = { ...validStat, source: "billing" };

    const validInternalLink: CommandLinkProps = {
      command: { type: "navigate", to: "stories" },
      href: "#stories-heading",
      dispatch: noopDispatch,
      children: "Podsumowanie",
    };
    const validExternalLink: CommandLinkProps = {
      command: { type: "source.open", source: "prices", link: "provider" },
      href: "https://example.com",
      external: true,
      dispatch: noopDispatch,
      children: "Źródło",
    };
    // @ts-expect-error internal navigation links cannot be marked external
    const externalInternalLink: CommandLinkProps = {
      command: { type: "navigate", to: "stories" },
      href: "#stories-heading",
      external: true,
      dispatch: noopDispatch,
      children: "Podsumowanie",
    };
    const missingExternalFlag: CommandLinkProps = {
      // @ts-expect-error external source links must declare external: true
      command: { type: "source.open", source: "prices", link: "provider" },
      href: "https://example.com",
      dispatch: noopDispatch,
      children: "Źródło",
    };

    expect([
      validDisclosure,
      wrongVariantPair,
      unknownVariant,
      validEvidence,
      unknownSource,
      mixedEvidence,
      validStat,
      stringStat,
      unknownStatSource,
      validInternalLink,
      validExternalLink,
      externalInternalLink,
      missingExternalFlag,
    ]).toHaveLength(13);
  });
});

describe("lint contract enforcement", () => {
  it.each([
    [
      "raw <details> outside Disclosure.tsx",
      "export function BadDetails() { return <details><summary>x</summary></details>; }\n",
      "forbid-elements",
    ],
    [
      "raw <dialog> outside Evidence.tsx",
      "export function BadDialog() { return <dialog>x</dialog>; }\n",
      "forbid-elements",
    ],
    [
      "raw <a> outside CommandLink.tsx",
      'export function BadAnchor() { return <a href="https://example.com">x</a>; }\n',
      "forbid-elements",
    ],
    [
      "<button> without explicit type",
      "export function BadButton() { return <button>x</button>; }\n",
      "button-has-type",
    ],
  ] as const)("rejects %s in oxlint", (_, source, expectedRule) => {
    const probe = path.join(
      root,
      "src",
      `__contract-probe-${process.pid}-${Math.random().toString(36).slice(2)}.tsx`,
    );
    writeFileSync(probe, source, "utf8");
    try {
      let output = "";
      let failed = false;
      try {
        execFileSync(oxlintBin, ["--deny-warnings", probe], {
          cwd: root,
          encoding: "utf8",
          stdio: "pipe",
        });
      } catch (error) {
        failed = true;
        const execError = error as { stdout?: string; stderr?: string };
        output = `${execError.stdout ?? ""}\n${execError.stderr ?? ""}`;
      }
      expect(failed).toBe(true);
      expect(output).toContain(expectedRule);
    } finally {
      rmSync(probe, { force: true });
    }
  });
});
