import { today } from "./data";
import type { Point } from "./data";

export const MIN_DATE = "2024-06-14";

export type DaySelection = { kind: "today" } | { kind: "history"; date: string };

export type ReadingSelection = {
  day: DaySelection;
  start: string | null;
};

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const UTC_ISO_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|\+00:00)$/;

export function isValidCalendarDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function isValidDashboardDate(value: string | null, now = Date.now()): value is string {
  return value !== null && isValidCalendarDate(value) && value >= MIN_DATE && value <= today(now);
}

export function parseUtcIso(value: string | null): number | null {
  if (!value) return null;
  const match = UTC_ISO_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = match[7] ? Number(match[7].padEnd(3, "0")) : 0;
  const timestamp = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const check = new Date(timestamp);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second ||
    check.getUTCMilliseconds() !== ms
  ) {
    return null;
  }
  return timestamp;
}

export function canonicalUtcIso(iso: string): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return iso;
  return new Date(timestamp).toISOString().replace(/\.000Z$/, "Z");
}

export function parseReadingLink(search: string, now = Date.now()): ReadingSelection {
  const params = new URLSearchParams(search);
  const rawDate = params.get("date");
  if (!isValidDashboardDate(rawDate, now)) {
    return { day: { kind: "today" }, start: null };
  }
  const rawStart = params.get("start");
  const start = parseUtcIso(rawStart) !== null ? rawStart : null;
  return { day: { kind: "history", date: rawDate }, start };
}

export function findQuarterIndex(points: readonly Point[], startIso: string | null): number | null {
  const target = parseUtcIso(startIso);
  if (target === null) return null;
  const index = points.findIndex((point) => Date.parse(point.start) === target);
  return index === -1 ? null : index;
}

export function buildReadingHref(
  pathname: string,
  date: string | null,
  start: string | null,
): string {
  const params = new URLSearchParams();
  if (date) params.set("date", date);
  if (date && start) params.set("start", canonicalUtcIso(start));
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}
