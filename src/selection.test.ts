import { describe, expect, it } from "vitest";
import { intervalLabel, latestIndex, observationState, pointSchema } from "./data";
import { readingUrl, readSelection, selectedDate } from "./useDashboardDay";

describe("reading links", () => {
  const now = Date.parse("2026-10-25T12:00:00Z");
  const date = "2026-10-25";
  const href = "https://example.test/dashboard/?view=grid";
  function read(day: string, start?: string) {
    const url = new URL(href);
    url.searchParams.set("date", day);
    if (start !== undefined) url.searchParams.set("start", start);
    return readSelection(url, now);
  }

  it.each(["2026-10-25T00:15:00Z", "2026-10-25T01:15:00.000Z", "2026-10-24T22:00Z"])(
    "preserves the UTC instant %s on the Warsaw day",
    (start) => {
      const url = new URL(readingUrl(href, date, start));
      expect(url.pathname).toBe("/dashboard/");
      expect(url.searchParams.get("view")).toBe("grid");
      expect(readSelection(url, now)).toEqual({ kind: "history", date, start: Date.parse(start) });
      expect(read(date, start)).toEqual({ kind: "history", date, start: Date.parse(start) });
    },
  );

  it.each([
    undefined,
    "not-a-time",
    "2026-10-25T00:07:00Z",
    "2026-10-25T00:15:15Z",
    "2026-10-25T00:15:00.00001Z",
    "2026-10-25T00:15:00",
    "2026-10-25T23:00:00Z",
  ])("uses the linked day's default when the start is %s", (start) => {
    expect(read(date, start)).toEqual({ kind: "history", date });
  });

  it.each(["2026-09-31", "2026-9-14", "2024-06-13", "2026-10-26"])(
    "uses the normal initial day when the date is %s",
    (day) => {
      expect(read(day, "2026-10-25T00:15:00Z")).toEqual({ kind: "today" });
    },
  );
});

describe("Warsaw observation selection", () => {
  it("keeps the repeated autumn hour unambiguous", () => {
    expect(intervalLabel({ start: "2026-10-25T00:15:00Z", end: "2026-10-25T00:30:00Z" })).toBe(
      "02:15–02:30 (UTC+2)",
    );
    expect(intervalLabel({ start: "2026-10-25T01:15:00Z", end: "2026-10-25T01:30:00Z" })).toBe(
      "02:15–02:30 (UTC+1)",
    );
    expect(intervalLabel({ start: "2026-10-25T00:45:00Z", end: "2026-10-25T01:00:00Z" })).toBe(
      "02:45 UTC+2–02:00 UTC+1",
    );
  });
  it("follows Warsaw midnight without moving an explicit historical day", () => {
    const now = Date.parse("2026-10-24T22:01:00Z");
    expect(selectedDate({ kind: "today" }, now)).toBe("2026-10-25");
    expect(selectedDate({ kind: "history", date: "2026-10-23" }, now)).toBe("2026-10-23");
  });
  it("represents no observation rather than silently selecting a future measurement", () => {
    const point = pointSchema.parse({
      start: "2026-10-24T22:00:00Z",
      end: "2026-10-24T22:15:00Z",
      generationStart: "2026-10-24T22:00:00Z",
      generationEnd: "2026-10-24T22:15:00Z",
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
      generationMw: 100,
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
    const now = Date.parse("2026-10-24T22:05:00Z");
    expect(latestIndex([], now)).toBeNull();
    expect(latestIndex([point], now)).toBeNull();
    expect(latestIndex([{ ...point, generationMw: null }], now + 3_600_000)).toBeNull();
    expect(observationState(point, "2026-10-25", now)).toBe("Brak pomiaru");
    expect(latestIndex([point], now + 600_000)).toBe(0);
    expect(latestIndex([{ ...point, generationMw: null, demandMw: 18222 }], now + 600_000)).toBe(0);
    const hourly = { ...point, generationEnd: "2026-10-24T23:00:00Z" };
    expect(latestIndex([hourly], now + 600_000)).toBeNull();
    expect(latestIndex([hourly], now + 3_600_000)).toBe(0);
  });
});
