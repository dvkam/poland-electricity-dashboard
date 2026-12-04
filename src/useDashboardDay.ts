import { useEffect, useState } from "react";
import { z } from "zod";
import { today } from "./data";

export const firstDashboardDate = "2024-06-14";
type DaySelection = { kind: "today" } | { kind: "history"; date: string; start?: number };
const calendarDate = z.iso.date();
const utcDateTime = z.iso.datetime();

function validDate(date: string, now: number) {
  return date >= firstDashboardDate && date <= today(now) && calendarDate.safeParse(date).success;
}

export function readSelection(search: string, now: number): DaySelection {
  const params = new URLSearchParams(search);
  const date = params.get("date");
  if (!date || !validDate(date, now)) return { kind: "today" };
  const start = params.get("start");
  if (start && /T\d{2}:(?:00|15|30|45)(?::00(?:\.0+)?)?Z$/.test(start)) {
    const timestamp = Date.parse(start);
    if (
      utcDateTime.safeParse(start).success &&
      Number.isFinite(timestamp) &&
      today(timestamp) === date
    )
      return { kind: "history", date, start: timestamp };
  }
  return { kind: "history", date };
}

export function selectionUrl(current: string, date?: string, start?: number) {
  const url = new URL(current);
  if (date) url.searchParams.set("date", date);
  else url.searchParams.delete("date");
  if (start !== undefined) url.searchParams.set("start", new Date(start).toISOString());
  else url.searchParams.delete("start");
  url.hash = "";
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
  const start = selection.kind === "history" ? selection.start : undefined;

  function navigate(next: DaySelection, current = Date.now()) {
    const url =
      next.kind === "history"
        ? selectionUrl(window.location.href, next.date, next.start)
        : selectionUrl(window.location.href);
    if (url !== window.location.href) window.history.pushState(null, "", url);
    setNow(current);
    setSelection(next);
  }

  return {
    date,
    now,
    start,
    selectDate: (nextDate: string) => {
      const current = Date.now();
      if (validDate(nextDate, current) && nextDate !== date)
        navigate(
          nextDate === today(current) ? { kind: "today" } : { kind: "history", date: nextDate },
          current,
        );
    },
    selectToday: () => {
      if (selection.kind !== "today") navigate({ kind: "today" });
    },
    selectStart: (nextStart: number) => {
      if (nextStart !== start) navigate({ kind: "history", date, start: nextStart });
    },
  };
}
