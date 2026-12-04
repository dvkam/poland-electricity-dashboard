import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { today } from "./data";
import { parseReadingLink, readingUrl } from "./readingLink";
import type { ReadingLink } from "./readingLink";

type DaySelection = { kind: "today" } | { kind: "history"; date: string };

export function selectedDate(selection: DaySelection, now: number): string {
  return selection.kind === "today" ? today(now) : selection.date;
}

export function useDashboardDay() {
  function readLocation() {
    return parseReadingLink(new URLSearchParams(window.location.search), Date.now());
  }
  const [reading, setReading] = useState(readLocation);
  const [preview, setPreview] = useState<{ date: string; start: string } | null>(null);
  const [now, setNow] = useState(Date.now);
  const date = selectedDate(
    reading ? { kind: "history", date: reading.date } : { kind: "today" },
    now,
  );
  const pendingDate = useRef(date);
  useLayoutEffect(() => {
    pendingDate.current = date;
  }, [date]);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const interval = window.setInterval(update, 30_000);
    const restore = () => {
      const reading = readLocation();
      const now = Date.now();
      pendingDate.current = reading?.date ?? today(now);
      setReading(reading);
      setPreview(null);
      setNow(now);
    };
    document.addEventListener("visibilitychange", update);
    window.addEventListener("popstate", restore);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("popstate", restore);
    };
  }, []);
  const selectReading = useCallback((next: ReadingLink | null, sameQuarter?: boolean) => {
    const current = Date.now();
    const url = new URL(window.location.href);
    const nextUrl = readingUrl(url, next);
    const currentReading = parseReadingLink(url.searchParams, current);
    const sameReading =
      next?.start && next.date === currentReading?.date && next.start === currentReading.start;
    if (nextUrl.href !== url.href && !sameReading) {
      if (sameQuarter && !currentReading?.start && next?.date === pendingDate.current) {
        window.history.replaceState(window.history.state, "", nextUrl);
      } else {
        window.history.pushState(null, "", nextUrl);
      }
    }
    pendingDate.current = next?.date ?? today(current);
    setNow(current);
    setReading(next);
    setPreview(null);
  }, []);
  const getPendingDate = useCallback(() => pendingDate.current, []);
  return { date, now, reading, preview, setPreview, selectReading, getPendingDate };
}
