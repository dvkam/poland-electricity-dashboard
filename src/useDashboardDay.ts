import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { today } from "./data";

export const firstDashboardDate = "2024-06-14";
const isoDate = z.iso.date();
const utcDateTime = z.iso.datetime();

type DaySelection = { kind: "today" } | { kind: "history"; date: string; start?: number | null };

export function selectedDate(selection: DaySelection, now: number): string {
  return selection.kind === "today" ? today(now) : selection.date;
}

export function isDashboardDate(date: string, now = Date.now()): boolean {
  return date >= firstDashboardDate && date <= today(now) && isoDate.safeParse(date).success;
}

export function readReadingSelection(params: URLSearchParams, now = Date.now()): DaySelection {
  const date = params.get("date");
  if (!date || !isDashboardDate(date, now)) return { kind: "today" };
  const utcStart = params.get("start")?.replace(/\+00:00$/, "Z");
  const start =
    utcStart &&
    utcDateTime.safeParse(utcStart).success &&
    /T\d{2}:\d{2}(?::00(?:\.0+)?)?Z$/.test(utcStart)
      ? Date.parse(utcStart)
      : NaN;
  return {
    kind: "history",
    date,
    start: start % 900_000 === 0 && today(start) === date ? start : null,
  };
}

export function readingUrl(href: string, date: string | null, start: number | null = null): URL {
  const url = new URL(href);
  if (date === null) url.searchParams.delete("date");
  else url.searchParams.set("date", date);
  if (start === null) url.searchParams.delete("start");
  else url.searchParams.set("start", new Date(start).toISOString());
  return url;
}

export function useDashboardDay() {
  const [selection, setSelection] = useState(() =>
    readReadingSelection(new URLSearchParams(window.location.search)),
  );
  const [now, setNow] = useState(Date.now);
  const [preview, setPreview] = useState<number | null>(null);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const restore = () => {
      const current = Date.now();
      setNow(current);
      setSelection(readReadingSelection(new URLSearchParams(window.location.search), current));
      setPreview(null);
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

  const navigate = useCallback((date: string | null, start: number | null, replace: boolean) => {
    const href = window.location.href;
    const url = readingUrl(href, date, start);
    if (url.href !== href) {
      if (replace) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
    }
    setNow(Date.now());
    setSelection(date === null ? { kind: "today" } : { kind: "history", date, start });
    setPreview(null);
  }, []);

  const date = selectedDate(selection, now);
  const start = selection.kind === "history" ? (selection.start ?? null) : null;
  return {
    date,
    now,
    start,
    preview,
    setPreview,
    selectDate: (value: string) => {
      if (isDashboardDate(value) && value !== date) navigate(value, null, false);
    },
    selectToday: () => navigate(null, null, date === today() && start === null),
    selectQuarter: useCallback(
      (value: number, alreadyDisplayed: boolean) => {
        if (value !== start) navigate(date, value, alreadyDisplayed);
        else setPreview(null);
      },
      [date, navigate, start],
    ),
    selectLatest: (alreadyDisplayed: boolean) => {
      if (start !== null) navigate(date, null, alreadyDisplayed);
    },
  };
}
