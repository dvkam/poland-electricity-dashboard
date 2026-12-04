import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { today } from "./data";

type DaySelection = { kind: "today" } | { kind: "history"; date: string; start?: number };
export const firstDate = "2024-06-14";
const dateSchema = z.iso.date();
const utcDateTime = z.iso.datetime().or(z.iso.datetime({ precision: -1 }));

function validDate(date: string, now: number): boolean {
  return date >= firstDate && date <= today(now) && dateSchema.safeParse(date).success;
}

export function readSelection(url: URL, now = Date.now()): DaySelection {
  const date = url.searchParams.get("date");
  if (!date || !validDate(date, now)) return { kind: "today" };
  const start = url.searchParams.get("start");
  if (
    start &&
    utcDateTime.safeParse(start).success &&
    /T\d{2}:(00|15|30|45)(?::00(?:\.0+)?)?Z$/.test(start)
  ) {
    const instant = Date.parse(start);
    if (today(instant) === date) return { kind: "history", date, start: instant };
  }
  return { kind: "history", date };
}

export function readingUrl(href: string, date?: string, start?: string): string {
  const url = new URL(href);
  if (date) url.searchParams.set("date", date);
  else url.searchParams.delete("date");
  if (start) url.searchParams.set("start", new Date(start).toISOString());
  else url.searchParams.delete("start");
  return url.href;
}

function updateUrl(href: string, replace = false) {
  if (href === window.location.href) return;
  if (replace) window.history.replaceState(window.history.state, "", href);
  else window.history.pushState(null, "", href);
}

export function selectedDate(selection: DaySelection, now: number): string {
  return selection.kind === "today" ? today(now) : selection.date;
}

export function useDashboardDay() {
  const [selection, setSelection] = useState(() => readSelection(new URL(window.location.href)));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const restore = () => {
      const current = Date.now();
      setNow(current);
      setSelection(readSelection(new URL(window.location.href), current));
    };
    const interval = window.setInterval(update, 30_000);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("popstate", restore);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("popstate", restore);
    };
  }, []);
  const date = selectedDate(selection, now);
  const selectQuarter = useCallback(
    (start: string, sameQuarter: boolean) => {
      updateUrl(readingUrl(window.location.href, date, start), sameQuarter);
      setSelection({ kind: "history", date, start: Date.parse(start) });
    },
    [date],
  );
  return {
    date,
    now,
    start: selection.kind === "history" ? selection.start : undefined,
    selectQuarter,
    selectDate: (date: string) => {
      const current = Date.now();
      if (!validDate(date, current)) return;
      const isToday = date === today(current);
      updateUrl(readingUrl(window.location.href, isToday ? undefined : date));
      setNow(current);
      setSelection(isToday ? { kind: "today" } : { kind: "history", date });
    },
  };
}
