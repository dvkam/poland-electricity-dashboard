import { useEffect, useState } from "react";
import { today } from "./data";

type DaySelection = { kind: "today" } | { kind: "history"; date: string; start?: number };

export const earliestDate = "2024-06-14";

function isCalendarDate(date: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    new Date(date + "T00:00:00Z").toJSON()?.slice(0, 10) === date
  );
}

function readSelection(search: string, now: number): DaySelection {
  const params = new URLSearchParams(search);
  const date = params.get("date");
  if (!date || date < earliestDate || date > today(now) || !isCalendarDate(date)) {
    return { kind: "today" };
  }
  const value = params.get("start");
  if (
    value &&
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):\d{2}(?::00(?:\.0+)?)?(?:Z|\+00:00)$/.test(value) &&
    isCalendarDate(value.slice(0, 10))
  ) {
    const start = Date.parse(value);
    if (start % 900_000 === 0 && today(start) === date) return { kind: "history", date, start };
  }
  return { kind: "history", date };
}

function selectionUrl(selection: DaySelection): string {
  const url = new URL(window.location.href);
  if (selection.kind === "history") url.searchParams.set("date", selection.date);
  else url.searchParams.delete("date");
  if (selection.kind === "history" && selection.start !== undefined) {
    url.searchParams.set("start", new Date(selection.start).toISOString());
  } else {
    url.searchParams.delete("start");
  }
  return url.href;
}

export function selectedDate(selection: DaySelection, now: number): string {
  return selection.kind === "today" ? today(now) : selection.date;
}

export function useDashboardDay() {
  const [now, setNow] = useState(Date.now);
  const [selection, setSelection] = useState(() => readSelection(window.location.search, now));
  useEffect(() => {
    const update = () => setNow(Date.now());
    const restore = () => {
      const current = Date.now();
      setNow(current);
      setSelection(readSelection(window.location.search, current));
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
  function navigate(next: DaySelection, replace = false) {
    const href = selectionUrl(next);
    if (href !== window.location.href) {
      if (replace) window.history.replaceState(null, "", href);
      else window.history.pushState(null, "", href);
    }
    setNow(Date.now());
    setSelection(next);
  }
  function reading(start: string): DaySelection {
    return { kind: "history", date, start: Date.parse(start) };
  }
  return {
    date,
    now,
    start: selection.kind === "history" ? selection.start : undefined,
    selectDate: (nextDate: string) => {
      const current = today();
      if (nextDate < earliestDate || nextDate > current || !isCalendarDate(nextDate)) return;
      if (nextDate === current) navigate({ kind: "today" });
      else if (nextDate !== date) navigate({ kind: "history", date: nextDate });
    },
    selectQuarter: (start: string, sameQuarter: boolean) => navigate(reading(start), sameQuarter),
    shareHref: (start: string) => selectionUrl(reading(start)),
  };
}
