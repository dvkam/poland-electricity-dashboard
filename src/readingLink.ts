import { z } from "zod/mini";
import { today } from "./data";
import type { Point } from "./data";

export const earliestDate = "2024-06-14";
const dateSchema = z.iso.date();
const startSchema = z.iso.datetime();

export type ReadingLink = { date: string; start: string | null };

export function parseReadingLink(params: URLSearchParams, now: number): ReadingLink | null {
  const date = params.get("date");
  if (!date || !dateSchema.safeParse(date).success || date < earliestDate || date > today(now)) {
    return null;
  }
  const value = params.get("start");
  const time =
    value && startSchema.safeParse(value).success && !/\.[0-9]*[1-9]/.test(value)
      ? Date.parse(value)
      : NaN;
  const start =
    Number.isFinite(time) && time % 900_000 === 0 && today(time) === date
      ? new Date(time).toISOString()
      : null;
  return { date, start };
}

export function readingIndex(points: readonly Pick<Point, "start">[], start: string | null) {
  if (!start) return null;
  const time = Date.parse(start);
  const index = points.findIndex((point) => Date.parse(point.start) === time);
  return index < 0 ? null : index;
}

export function readingUrl(url: URL, reading: ReadingLink | null): URL {
  const next = new URL(url);
  if (reading) next.searchParams.set("date", reading.date);
  else next.searchParams.delete("date");
  if (reading?.start) next.searchParams.set("start", reading.start);
  else next.searchParams.delete("start");
  return next;
}

export function shareReadingHref(location: URL, date: string, point: Pick<Point, "start">): string {
  const url = new URL(location);
  url.search = "";
  url.hash = "";
  return readingUrl(url, { date, start: new Date(point.start).toISOString() }).href;
}
