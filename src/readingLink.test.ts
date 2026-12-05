import { expect, test } from "vitest";
import { parseReadingLink, readingIndex, readingUrl, shareReadingHref } from "./readingLink";

const now = Date.parse("2026-10-25T18:00:00Z");
const date = "2026-10-25";
const first = "2026-10-25T00:15:00Z";
const second = "2026-10-25T01:15:00Z";

test.each(["/", "/poland-electricity-dashboard/"])("builds exact share URLs at %s", (path) => {
  const location = new URL(path + "?unrelated=1#main", "https://example.com");
  const url = new URL(shareReadingHref(location, date, { start: second }));
  expect(url.pathname).toBe(path);
  expect([...url.searchParams]).toEqual([
    ["date", date],
    ["start", "2026-10-25T01:15:00.000Z"],
  ]);
  expect(url.hash).toBe("");
  expect(readingUrl(location, { date, start: second }).searchParams.get("unrelated")).toBe("1");
  expect(readingUrl(url, null).search).toBe("");
});

test("matches Warsaw quarters by instant, including both instances of 02:15", () => {
  const points = [{ start: first }, { start: second }];
  for (const [index, start] of [first, second].entries()) {
    const reading = parseReadingLink(new URLSearchParams({ date, start }), now);
    expect(reading).toEqual({ date, start: new Date(start).toISOString() });
    expect(readingIndex(points, reading!.start)).toBe(index);
  }
  const midnight = "2026-10-24T22:00:00Z";
  expect(parseReadingLink(new URLSearchParams({ date, start: midnight }), now)?.start).toBe(
    "2026-10-24T22:00:00.000Z",
  );
  expect(readingIndex(points, midnight)).toBeNull();
});

test.each(["", "2026-02-30", "2026-2-01", "2024-06-13", "2026-10-26"])(
  "ignores an invalid or unsupported date: %s",
  (date) => {
    expect(parseReadingLink(new URLSearchParams({ date, start: first }), now)).toBeNull();
  },
);

test.each([
  "",
  "2026-10-25T01:15:00+00:00",
  "2026-10-25T01:15",
  "2026-10-25T01:15:00.0001Z",
  "2026-10-25T01:16:00Z",
  "2026-10-24T21:45:00Z",
  "2026-10-25T23:00:00Z",
])("retains a valid date for a missing or unusable start: %s", (start) => {
  expect(parseReadingLink(new URLSearchParams(start ? { date, start } : { date }), now)).toEqual({
    date,
    start: null,
  });
});
