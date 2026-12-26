/// <reference types="node" />
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { z as classic } from "zod";
import { fixtureDay, fixturePseDay } from "../tests/fixtures";
import {
  daySchema,
  isPseGeneration,
  latestIndex,
  numberLabel,
  pointSchema,
  renewableEnergyShare,
  shiftDate,
  timeLabel,
  today,
} from "./data";

const classicNullableNumber = classic.number().finite().nullable();
const classicTimestamp = classic.string().datetime({ offset: true });
const classicBorderCodes = ["DE", "CZ", "SK", "UA", "LT", "SE"] as const;
const classicSourceSchema = classic.object({
  id: classic.enum(["generation", "flows", "prices", "guidance"]),
  name: classic.string(),
  url: classic.string().url(),
  endpoint: classic.string().url(),
  demandEndpoint: classic.string().url().optional(),
  demandFetchedAt: classicTimestamp.nullable().optional(),
  demandCached: classic.boolean().optional(),
  demandRevalidating: classic.boolean().optional(),
  demandError: classic.string().nullable().optional(),
  fuelRevalidating: classic.boolean().optional(),
  fuelError: classic.string().nullable().optional(),
  note: classic.string(),
  fetchedAt: classicTimestamp.nullable(),
  providerGeneratedAt: classicTimestamp.nullable().optional(),
  cached: classic.boolean(),
  revalidating: classic.boolean().optional(),
  error: classic.string().nullable(),
});
const classicPointSchema = classic.object({
  start: classicTimestamp,
  end: classicTimestamp,
  generationStart: classicTimestamp.nullable(),
  generationEnd: classicTimestamp.nullable(),
  generation: classic.object({
    coal: classicNullableNumber,
    lignite: classicNullableNumber,
    gas: classicNullableNumber,
    wind: classicNullableNumber,
    solar: classicNullableNumber,
    hydro: classicNullableNumber,
    biomass: classicNullableNumber,
    storage: classicNullableNumber,
    other: classicNullableNumber,
  }),
  generationMw: classicNullableNumber,
  demandMw: classicNullableNumber,
  renewablePercent: classicNullableNumber,
  pumpingMw: classicNullableNumber,
  netImportMw: classicNullableNumber,
  flows: classic.array(
    classic.object({
      country: classic.enum(classicBorderCodes),
      from: classic.string(),
      to: classic.string(),
      mw: classicNullableNumber,
      signedImportMw: classicNullableNumber,
      importMw: classicNullableNumber.optional(),
      exportMw: classicNullableNumber.optional(),
      importPublishedAt: classicTimestamp.nullable().optional(),
      exportPublishedAt: classicTimestamp.nullable().optional(),
      kind: classic.literal("physical"),
      publishedAt: classicTimestamp.nullable(),
    }),
  ),
  rcePlnMwh: classicNullableNumber,
  pricePublishedAt: classicTimestamp.nullable(),
  guidance: classic.number().int().min(0).max(3).nullable(),
  guidancePublishedAt: classicTimestamp.nullable(),
});
const classicQuarterMs = 15 * 60_000;
const classicDaySchema = classic
  .object({
    schemaVersion: classic.literal(1),
    date: classic.string(),
    timezone: classic.literal("Europe/Warsaw"),
    generatedAt: classicTimestamp,
    sources: classic.array(classicSourceSchema),
    points: classic.array(classicPointSchema).min(92).max(100),
  })
  .refine(({ sources }) => new Set(sources.map(({ id }) => id)).size === sources.length, {
    path: ["sources"],
    message: "Source IDs must be unique",
  })
  .refine(
    ({ points }) =>
      points.every(({ flows }) => new Set(flows.map((flow) => flow.country)).size === flows.length),
    { path: ["points"], message: "Each quarter can have only one net flow per border" },
  )
  .refine(
    ({ date, points }) => {
      const first = points[0];
      if (!first) return false;
      const start = Date.parse(first.start);
      const end = start + points.length * classicQuarterMs;
      return (
        start % classicQuarterMs === 0 &&
        today(start) === date &&
        today(start - 1) !== date &&
        today(end - 1) === date &&
        today(end) !== date &&
        points.every(
          (point, index) =>
            !/\.[0-9]*[1-9]/.test(point.start) &&
            !/\.[0-9]*[1-9]/.test(point.end) &&
            Date.parse(point.start) === start + index * classicQuarterMs &&
            Date.parse(point.end) === start + (index + 1) * classicQuarterMs,
        )
      );
    },
    { path: ["points"], message: "Quarters must cover the Warsaw day in chronological order" },
  );

const empty = pointSchema.parse({
  start: "2026-09-13T22:00:00Z",
  end: "2026-09-13T22:15:00Z",
  generationStart: null,
  generationEnd: null,
  generation: {
    coal: null,
    lignite: null,
    gas: null,
    wind: null,
    solar: null,
    hydro: null,
    biomass: null,
    storage: null,
    other: null,
  },
  generationMw: null,
  demandMw: null,
  renewablePercent: null,
  pumpingMw: null,
  netImportMw: null,
  flows: [],
  rcePlnMwh: null,
  pricePublishedAt: null,
  guidance: null,
  guidancePublishedAt: null,
});

function expectEquivalent(payload: unknown, success: boolean) {
  const expected = classicDaySchema.safeParse(payload);
  const actual = daySchema.safeParse(payload);
  expect(expected.success).toBe(success);
  expect(actual.success).toBe(expected.success);
  if (expected.success && actual.success) expect(actual.data).toStrictEqual(expected.data);
  if (!expected.success && !actual.success) {
    const isBoundaryIssue = ({ code }: { code: string }) =>
      code === "custom" || code === "too_small" || code === "too_big";
    expect(actual.error.issues.filter(isBoundaryIssue)).toStrictEqual(
      expected.error.issues.filter(isBoundaryIssue),
    );
  }
}

describe("dashboard boundary schema equivalence", () => {
  const day = fixtureDay("2026-09-14");
  const [source] = day.sources;
  const flow = {
    country: "DE",
    from: "DE",
    to: "PL",
    mw: 0,
    signedImportMw: null,
    kind: "physical",
    publishedAt: null,
  };
  const withSource = (value: object) => ({ ...day, sources: [value] });
  const withPoint = (changes: object) => ({
    ...day,
    points: [{ ...empty, ...changes }, ...day.points.slice(1)],
  });

  it("parses the replay of the archived Energy-Charts and PSE records identically", () => {
    // Full output of replay_day.exe 2026-10-25 tests/source-records.
    const recording = new URL("../tests/archived-day.json.gz", import.meta.url);
    const archivedDay: unknown = JSON.parse(gunzipSync(readFileSync(recording)).toString("utf8"));
    expectEquivalent(archivedDay, true);
  });

  it("preserves PSE report metadata and identifies the provider by feed and endpoint", () => {
    const pse = fixturePseDay();
    expectEquivalent(pse, true);
    const fuel = pse.sources[0]!;
    expect(isPseGeneration(fuel)).toBe(true);
    expect(isPseGeneration({ ...fuel, id: "flows" })).toBe(false);
    expect(isPseGeneration({ ...fuel, endpoint: fuel.demandEndpoint! })).toBe(false);
    expectEquivalent(withSource({ ...fuel, demandFetchedAt: "invalid" }), false);
  });

  it("agrees on point counts outside the allowed range", () => {
    const spring = fixtureDay("2026-03-29");
    const autumn = fixtureDay("2026-10-25");
    expectEquivalent({ ...spring, points: spring.points.slice(0, -1) }, false);
    expectEquivalent({ ...autumn, points: [...autumn.points, empty] }, false);
  });

  it.each([
    ["below minimum", -1, false],
    ["minimum", 0, true],
    ["maximum", 3, true],
    ["above maximum", 4, false],
    ["fraction", 1.5, false],
    ["null", null, true],
    ["undefined", undefined, false],
  ] as const)("agrees on guidance: %s", (_, guidance, success) => {
    expectEquivalent(withPoint({ guidance }), success);
  });

  it.each([
    ["UTC", "2026-10-25T00:15:00Z", true],
    ["positive offset", "2026-10-25T02:15:00+02:00", true],
    ["negative offset", "2026-10-24T19:15:00-05:00", true],
    ["missing offset", "2026-10-25T02:15:00", false],
    ["offset without colon", "2026-10-25T02:15:00+0200", false],
    ["out-of-range offset", "2026-10-25T02:15:00+24:00", false],
    ["malformed calendar date", "2026-02-30T02:15:00+02:00", false],
    ["null day timestamp", null, false],
  ] as const)("agrees on timestamps: %s", (_, generatedAt, success) => {
    expectEquivalent({ ...day, generatedAt }, success);
  });

  it.each([
    [
      "non-HTTP URL and normalization",
      { url: " mailto:info@example.com ", endpoint: " https://example.com/data " },
      true,
    ],
    ["relative URL", { url: "/about" }, false],
    ["malformed endpoint", { endpoint: "https://" }, false],
  ] as const)("agrees on source URLs: %s", (_, changes, success) => {
    expectEquivalent(withSource({ ...source, ...changes }), success);
  });

  it.each([
    ["optional fields omitted", {}, true],
    [
      "nullable fields explicitly null",
      { fetchedAt: null, providerGeneratedAt: null, error: null },
      true,
    ],
    [
      "optional fields set",
      { providerGeneratedAt: "2026-10-25T02:15:00+02:00", revalidating: false },
      true,
    ],
    [
      "optional fields explicitly undefined",
      { providerGeneratedAt: undefined, revalidating: undefined },
      true,
    ],
    ["optional but non-nullable flag", { revalidating: null }, false],
    ["required timestamp undefined", { fetchedAt: undefined }, false],
  ] as const)("agrees on source field presence: %s", (_, changes, success) => {
    expectEquivalent(withSource({ ...source, ...changes }), success);
  });

  it.each([
    ["optional fields omitted", {}, true],
    [
      "optional fields null",
      { importMw: null, exportMw: null, importPublishedAt: null, exportPublishedAt: null },
      true,
    ],
    [
      "optional fields set",
      {
        importMw: 1,
        exportMw: 0,
        importPublishedAt: "2026-10-25T02:15:00+02:00",
        exportPublishedAt: "2026-10-25T02:15:00+01:00",
      },
      true,
    ],
    ["invalid optional timestamp", { importPublishedAt: "2026-10-25T02:15:00" }, false],
    ["required nullable value undefined", { signedImportMw: undefined }, false],
    ["invalid border code", { country: "FR" }, false],
    ["invalid flow kind", { kind: "commercial" }, false],
  ] as const)("agrees on flow fields: %s", (_, changes, success) => {
    expectEquivalent(withPoint({ flows: [{ ...flow, ...changes }] }), success);
  });

  it("rejects duplicate borders before the map and CSV can select different rows", () => {
    expectEquivalent(withPoint({ flows: [flow, { ...flow, signedImportMw: 12, mw: 12 }] }), false);
  });

  it.each([Infinity, -Infinity, NaN, "10000"])("rejects invalid demand %s", (demandMw) => {
    expectEquivalent(withPoint({ demandMw }), false);
  });

  it("rejects absent required nullable fields", () => {
    const { error: _error, ...sourceWithoutError } = { ...source };
    expectEquivalent(withSource(sourceWithoutError), false);
  });

  it("strips unknown fields while retaining explicit nulls", () => {
    expectEquivalent(
      { ...withPoint({ unexpected: true, demandMw: null }), unexpected: true },
      true,
    );
  });
});

describe("electricity data semantics", () => {
  it("formats missing data differently from real zero", () => {
    expect(numberLabel(null)).toBe("—");
    expect(numberLabel(0)).toBe("0,0");
  });
  it("rejects unvalidated upstream payloads", () => {
    expect(daySchema.safeParse({ points: [{ demandMw: "10000" }] }).success).toBe(false);
  });
  it.each(["2026-03-29", "2026-09-14", "2026-10-25"])(
    "accepts the complete Warsaw quarter grid on %s",
    (date) => {
      expectEquivalent(fixtureDay(date), true);
    },
  );
  it("rejects invalid quarter grids and duplicate sources", () => {
    const day = fixtureDay();
    const [first, second, ...rest] = day.points;
    if (!first || !second) throw new Error("Missing test quarters");
    const invalid = [
      { ...day, date: "2026-10-24" },
      { ...day, points: day.points.slice(0, -1) },
      { ...day, points: day.points.slice(1) },
      { ...day, points: [first, first, ...rest] },
      { ...day, points: [second, first, ...rest] },
      { ...day, points: [{ ...first, end: second.end }, second, ...rest] },
      { ...day, points: [{ ...first, start: "2026-10-24T22:00:00.000000001Z" }, second, ...rest] },
      { ...day, sources: [...day.sources, ...day.sources] },
    ];
    for (const payload of invalid) expectEquivalent(payload, false);
  });
  it("retains negative prices", () => {
    expect(pointSchema.parse({ ...empty, rcePlnMwh: -100 }).rcePlnMwh).toBe(-100);
  });
  it("excludes future and missing generation from latest observation", () => {
    const values = [
      { ...empty, generationMw: 100 },
      { ...empty, start: "2026-09-13T22:15:00Z", end: "2026-09-13T22:30:00Z" },
      { ...empty, generationMw: 300, start: "2026-09-13T22:30:00Z", end: "2026-09-13T22:45:00Z" },
    ];
    expect(latestIndex(values, Date.parse("2026-09-13T22:35:00Z"))).toBe(0);
  });
  it("weights the renewable share by energy, not average percentages", () => {
    expect(
      renewableEnergyShare([
        {
          ...empty,
          generation: { ...empty.generation, storage: 50 },
          generationMw: 150,
          renewablePercent: 100,
        },
        {
          ...empty,
          generation: { ...empty.generation, storage: 0 },
          generationMw: 300,
          renewablePercent: 0,
        },
      ]),
    ).toBe(25);
  });
  it("does not infer a renewable share from missing observations", () => {
    expect(renewableEnergyShare([empty])).toBeNull();
  });
  it("uses Warsaw time across spring DST", () => {
    expect(timeLabel("2026-03-29T00:45:00Z")).toBe("01:45");
    expect(timeLabel("2026-03-29T01:00:00Z")).toBe("03:00");
  });
  it("preserves repeated autumn clock labels for distinct UTC instants", () => {
    expect(timeLabel("2026-10-25T00:15:00Z")).toBe("02:15");
    expect(timeLabel("2026-10-25T01:15:00Z")).toBe("02:15");
  });
  it("changes calendar days without drifting across DST", () => {
    expect(shiftDate("2026-03-29", 1)).toBe("2026-03-30");
    expect(shiftDate("2026-10-25", -1)).toBe("2026-10-24");
  });
});
