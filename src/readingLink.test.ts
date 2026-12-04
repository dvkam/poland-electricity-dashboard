import { describe, expect, it } from "vitest";
import { fixtureDay } from "../tests/fixtures";
import {
  buildReadingHref,
  canonicalUtcIso,
  findQuarterIndex,
  isValidCalendarDate,
  isValidDashboardDate,
  parseReadingLink,
  parseUtcIso,
} from "./readingLink";

describe("reading links", () => {
  const now = Date.parse("2026-10-25T12:00:00Z");

  it("validates calendar and dashboard dates", () => {
    expect(isValidCalendarDate("2024-02-29")).toBe(true);
    expect(isValidCalendarDate("2025-02-29")).toBe(false);
    expect(isValidCalendarDate("2026-02-30")).toBe(false);
    expect(isValidCalendarDate("2026-13-01")).toBe(false);
    expect(isValidCalendarDate("2026-1-5")).toBe(false);

    expect(isValidDashboardDate("2024-06-14", now)).toBe(true);
    expect(isValidDashboardDate("2026-10-25", now)).toBe(true);
    expect(isValidDashboardDate("2024-06-13", now)).toBe(false);
    expect(isValidDashboardDate("2026-10-26", now)).toBe(false);
    expect(isValidDashboardDate("2026-02-30", now)).toBe(false);
    expect(isValidDashboardDate(null, now)).toBe(false);
  });

  it("parses strict ISO UTC timestamps and rejects malformed or local-offset values", () => {
    expect(parseUtcIso("2026-10-25T00:15:00Z")).toBe(Date.parse("2026-10-25T00:15:00Z"));
    expect(parseUtcIso("2026-10-25T00:15:00.000Z")).toBe(Date.parse("2026-10-25T00:15:00Z"));
    expect(parseUtcIso("2026-10-25T00:15:00+00:00")).toBe(Date.parse("2026-10-25T00:15:00Z"));
    expect(parseUtcIso("2026-10-25T02:15:00+02:00")).toBeNull();
    expect(parseUtcIso("2026-02-30T00:15:00Z")).toBeNull();
    expect(parseUtcIso("2026-10-25")).toBeNull();
    expect(parseUtcIso("not-a-timestamp")).toBeNull();
  });

  it("distinguishes repeated autumn hour instants and rejects out-of-day starts", () => {
    const autumn = fixtureDay("2026-10-25");
    expect(findQuarterIndex(autumn.points, "2026-10-25T00:15:00Z")).toBe(9);
    expect(findQuarterIndex(autumn.points, "2026-10-25T01:15:00Z")).toBe(13);
    expect(findQuarterIndex(autumn.points, "2026-10-25T00:10:00Z")).toBeNull();
    expect(findQuarterIndex(autumn.points, "2026-10-24T12:00:00Z")).toBeNull();
    expect(findQuarterIndex(autumn.points, "2026-10-25T23:00:00Z")).toBeNull();
    expect(findQuarterIndex(autumn.points, null)).toBeNull();
  });

  it("parses incoming reading links with fallbacks for invalid dates and starts", () => {
    expect(parseReadingLink("", now)).toEqual({ day: { kind: "today" }, start: null });
    expect(parseReadingLink("?date=2099-01-01&start=2099-01-01T10:00:00Z", now)).toEqual({
      day: { kind: "today" },
      start: null,
    });
    expect(parseReadingLink("?date=2026-02-30", now)).toEqual({
      day: { kind: "today" },
      start: null,
    });
    expect(parseReadingLink("?date=2026-09-14", now)).toEqual({
      day: { kind: "history", date: "2026-09-14" },
      start: null,
    });
    expect(parseReadingLink("?date=2026-09-14&start=invalid", now)).toEqual({
      day: { kind: "history", date: "2026-09-14" },
      start: null,
    });
    expect(parseReadingLink("?date=2026-10-25&start=2026-10-25T01:15:00Z", now)).toEqual({
      day: { kind: "history", date: "2026-10-25" },
      start: "2026-10-25T01:15:00Z",
    });
  });

  it("builds share links preserving root and deployment prefixes", () => {
    expect(canonicalUtcIso("2026-10-25T00:15:00.000Z")).toBe("2026-10-25T00:15:00Z");
    expect(buildReadingHref("/", "2026-10-25", "2026-10-25T00:15:00.000Z")).toBe(
      "/?date=2026-10-25&start=2026-10-25T00%3A15%3A00Z",
    );
    expect(buildReadingHref("/prad/", "2026-10-25", "2026-10-25T01:15:00Z")).toBe(
      "/prad/?date=2026-10-25&start=2026-10-25T01%3A15%3A00Z",
    );
    expect(buildReadingHref("/prad", "2026-09-14", null)).toBe("/prad?date=2026-09-14");
    expect(buildReadingHref("/prad/", null, null)).toBe("/prad/");
  });
});
