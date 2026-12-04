import { useEffect, useState } from "react";
import { z } from "zod";
import { today } from "./data";

export const firstDay = "2024-06-14";
type DaySelection = { kind: "today" } | { kind: "history"; date: string; start?: number };
const dayFormat = z.iso.date();
const utcQuarter =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):(?:00|15|30|45)(?::00(?:\.0+)?)?(?:Z|\+00:00)$/;

export function selectedDate(selection: DaySelection, now: number): string {
  return selection.kind === "today" ? today(now) : selection.date;
}

function validDay(date: string, now: number): boolean {
  return date >= firstDay && date <= today(now) && dayFormat.safeParse(date).success;
}

function selectionFromUrl(now: number): DaySelection {
  const params = new URLSearchParams(window.location.search);
  const date = params.get("date");
  if (!date || !validDay(date, now)) return { kind: "today" };

  const start = params.get("start");
  if (start && utcQuarter.test(start) && dayFormat.safeParse(start.slice(0, 10)).success) {
    const instant = Date.parse(start);
    if (Number.isFinite(instant) && today(instant) === date) {
      return { kind: "history", date, start: instant };
    }
  }
  return { kind: "history", date };
}

function selectionUrl(selection: DaySelection): URL {
  const url = new URL(window.location.href);
  if (selection.kind === "history") {
    url.searchParams.set("date", selection.date);
  } else {
    url.searchParams.delete("date");
  }
  if (selection.kind === "history" && selection.start !== undefined) {
    url.searchParams.set("start", new Date(selection.start).toISOString());
  } else {
    url.searchParams.delete("start");
  }
  return url;
}

export function readingLink(date: string, start: number): string {
  return selectionUrl({ kind: "history", date, start }).href;
}

export function useDashboardDay() {
  const [selection, setSelection] = useState(() => selectionFromUrl(Date.now()));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const restore = () => {
      const current = Date.now();
      setNow(current);
      setSelection(selectionFromUrl(current));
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

  function navigate(next: DaySelection, replace = false) {
    const url = selectionUrl(next);
    if (url.href !== window.location.href) {
      if (replace) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
    }
    setSelection(next);
  }

  const date = selectedDate(selection, now);
  return {
    date,
    now,
    start: selection.kind === "history" ? selection.start : undefined,
    selectDate: (date: string) => {
      const current = Date.now();
      if (!validDay(date, current)) return;
      setNow(current);
      navigate(date === today(current) ? { kind: "today" } : { kind: "history", date });
    },
    selectQuarter: (start: number, alreadyDisplayed: boolean) => {
      if (selection.kind === "history" && selection.start === start) return;
      navigate({ kind: "history", date, start }, alreadyDisplayed);
    },
    selectLatest: (alreadyDisplayed: boolean) => {
      navigate(
        selection.kind === "history" ? { kind: "history", date } : selection,
        alreadyDisplayed,
      );
    },
  };
}
