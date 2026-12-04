import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { today } from "./data";

type DaySelection = { kind: "today" } | { kind: "history"; date: string };
type ReadingSelection = DaySelection & { start: number | null };

export const firstDashboardDate = "2024-06-14";
const isoDate = z.iso.date();

function isDashboardDate(date: string, now: number): boolean {
  return date >= firstDashboardDate && date <= today(now) && isoDate.safeParse(date).success;
}

export function readSelection(params: URLSearchParams, now: number): ReadingSelection {
  const date = params.get("date");
  if (!date || !isDashboardDate(date, now)) return { kind: "today", start: null };

  const value = params.get("start");
  const instant =
    value && /^\d{4}-\d{2}-\d{2}T\d{2}:(00|15|30|45)(?::00(?:\.0+)?)?(Z|\+00:00)$/.test(value)
      ? Date.parse(value)
      : NaN;
  const start =
    Number.isFinite(instant) &&
    new Date(instant).toISOString().slice(0, 10) === value?.slice(0, 10) &&
    today(instant) === date
      ? instant
      : null;
  return { kind: "history", date, start };
}

function selectionUrl(date: string | null, start: number | null): URL {
  const url = new URL(window.location.href);
  if (date === null) url.searchParams.delete("date");
  else url.searchParams.set("date", date);
  if (start === null) url.searchParams.delete("start");
  else url.searchParams.set("start", new Date(start).toISOString());
  return url;
}

export function readingHref(date: string, start: string): string {
  return selectionUrl(date, Date.parse(start)).href;
}

export function selectedDate(selection: DaySelection, now: number): string {
  return selection.kind === "today" ? today(now) : selection.date;
}

export function useDashboardDay() {
  const [now, setNow] = useState(Date.now);
  const [selection, setSelection] = useState(() =>
    readSelection(new URLSearchParams(window.location.search), now),
  );
  const [preview, setPreview] = useState<{ date: string; index: number } | null>(null);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const restore = () => {
      const current = Date.now();
      setNow(current);
      setSelection(readSelection(new URLSearchParams(window.location.search), current));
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
  const updateSelection = useCallback((next: ReadingSelection, replace: boolean) => {
    const url = selectionUrl(next.kind === "history" ? next.date : null, next.start);
    if (url.href !== window.location.href) {
      if (replace) window.history.replaceState(window.history.state, "", url);
      else window.history.pushState(null, "", url);
    }
    setSelection(next);
    setPreview(null);
  }, []);
  const date = selectedDate(selection, now);
  const previewInterval = useCallback(
    (index: number | null) => setPreview(index === null ? null : { date, index }),
    [date],
  );
  const selectInterval = useCallback(
    (start: string, sameQuarter: boolean) =>
      updateSelection({ kind: "history", date, start: Date.parse(start) }, sameQuarter),
    [date, updateSelection],
  );
  return {
    date,
    now,
    start: selection.start,
    preview: preview?.date === date ? preview.index : null,
    previewInterval,
    selectInterval,
    selectLatest: (sameQuarter: boolean) =>
      updateSelection({ ...selection, start: null }, sameQuarter),
    selectDate: (date: string) => {
      const current = Date.now();
      if (!isDashboardDate(date, current)) return;
      setNow(current);
      updateSelection(
        date === today(current)
          ? { kind: "today", start: null }
          : { kind: "history", date, start: null },
        date === selectedDate(selection, current) && selection.start === null,
      );
    },
  };
}
