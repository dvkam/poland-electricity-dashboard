import { useEffect, useState } from "react";
import { z } from "zod";
import { quarterMs, today } from "./data";

export const earliestDay = "2024-06-14";
type DaySelection = { kind: "today" } | { kind: "history"; date: string; start?: number };
const isoDate = z.iso.date();
const isoStart = z.iso.datetime();

export function validDay(date: string, now = Date.now()): boolean {
  return date >= earliestDay && date <= today(now) && isoDate.safeParse(date).success;
}

export function selectedDate(selection: DaySelection, now: number): string {
  return selection.kind === "today" ? today(now) : selection.date;
}

function readSelection(): DaySelection {
  const params = new URLSearchParams(window.location.search);
  const date = params.get("date");
  if (!date || !validDay(date)) return { kind: "today" };
  const start = params.get("start");
  if (start && isoStart.safeParse(start).success && !/\.\d*[1-9]\d*Z$/.test(start)) {
    const instant = Date.parse(start);
    if (instant % quarterMs === 0 && today(instant) === date) {
      return { kind: "history", date, start: instant };
    }
  }
  return { kind: "history", date };
}

export function readingUrl(date: string | null, start?: number): URL {
  const url = new URL(window.location.href);
  if (date === null) url.searchParams.delete("date");
  else url.searchParams.set("date", date);
  if (start === undefined) url.searchParams.delete("start");
  else url.searchParams.set("start", new Date(start).toISOString());
  return url;
}

export function useDashboardDay() {
  const [selection, setSelection] = useState(readSelection);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const restore = () => {
      update();
      setSelection(readSelection());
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
  const start = selection.kind === "history" ? selection.start : undefined;
  return {
    date,
    now,
    start,
    selectReading: (day: string | null, quarter: number | undefined, sameReading: boolean) => {
      const url = readingUrl(day, quarter);
      if (url.href === window.location.href) return;
      if (sameReading) window.history.replaceState(window.history.state, "", url);
      else window.history.pushState(null, "", url);
      setNow(Date.now());
      setSelection(readSelection());
    },
  };
}
