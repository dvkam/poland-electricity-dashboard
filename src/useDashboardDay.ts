import { useEffect, useState } from "react";
import { z } from "zod";
import { today } from "./data";

export const firstDashboardDate = "2024-06-14";
const isoDate = z.iso.date();
const utcQuarter = z.iso.datetime().regex(/T\d{2}:\d{2}(?::00(?:\.0+)?)?Z$/);
type DaySelection = { kind: "today" } | { kind: "history"; date: string; start?: number };

export function selectedDate(selection: DaySelection, now: number): string {
  return selection.kind === "today" ? today(now) : selection.date;
}

export function isDashboardDate(date: string, now: number): boolean {
  return date >= firstDashboardDate && date <= today(now) && isoDate.safeParse(date).success;
}

function readSelection({ searchParams }: URL, now: number): DaySelection {
  const date = searchParams.get("date");
  if (!date || !isDashboardDate(date, now)) return { kind: "today" };
  const raw = searchParams.get("start");
  if (raw && utcQuarter.safeParse(raw).success) {
    const start = Date.parse(raw);
    if (start % 900_000 === 0 && today(start) === date) return { kind: "history", date, start };
  }
  return { kind: "history", date };
}

export function readingUrl(date: string | null, start: number | null = null): URL {
  const url = new URL(window.location.href);
  if (date === null) url.searchParams.delete("date");
  else url.searchParams.set("date", date);
  if (start === null) url.searchParams.delete("start");
  else url.searchParams.set("start", new Date(start).toISOString());
  return url;
}

export function useDashboardDay() {
  const [now, setNow] = useState(Date.now);
  const [selection, setSelection] = useState(() =>
    readSelection(new URL(window.location.href), now),
  );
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
  const start = selection.kind === "history" ? (selection.start ?? null) : null;

  function navigate(day: string | null, quarter: number | null, replace = false) {
    const url = readingUrl(day, quarter);
    if (url.href !== window.location.href) {
      if (replace) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
    }
    const current = Date.now();
    setNow(current);
    setSelection(readSelection(url, current));
  }

  return {
    date,
    now,
    start,
    navigate,
  };
}
