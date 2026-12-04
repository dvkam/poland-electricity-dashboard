import { useCallback, useEffect, useState } from "react";
import { today } from "./data";
import {
  buildReadingHref,
  canonicalUtcIso,
  isValidDashboardDate,
  parseReadingLink,
  parseUtcIso,
} from "./readingLink";
import type { DaySelection, ReadingSelection } from "./readingLink";

export function selectedDate(selection: DaySelection, now: number): string {
  return selection.kind === "today" ? today(now) : selection.date;
}

function matchesLocation(search: string, nextDate: string | null, nextStart: string | null) {
  const params = new URLSearchParams(search);
  const currentDate = params.get("date");
  const currentStart = params.get("start");
  if (nextDate === null) return currentDate === null && currentStart === null;
  if (currentDate !== nextDate) return false;
  if (nextStart === null) return currentStart === null;
  const currentMs = parseUtcIso(currentStart);
  const nextMs = parseUtcIso(nextStart);
  return currentMs !== null && currentMs === nextMs;
}

function pushLocation(nextDate: string | null, nextStart: string | null) {
  if (matchesLocation(window.location.search, nextDate, nextStart)) return;
  const nextHref = buildReadingHref(window.location.pathname, nextDate, nextStart);
  window.history.pushState(null, "", nextHref);
}

export function useDashboardDay() {
  const [now, setNow] = useState(Date.now);
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [reading, setReading] = useState<ReadingSelection>(() =>
    parseReadingLink(window.location.search, now),
  );

  useEffect(() => {
    const update = () => setNow(Date.now());
    const interval = window.setInterval(update, 30_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      const current = Date.now();
      setNow(current);
      setPathname(window.location.pathname);
      setReading(parseReadingLink(window.location.search, current));
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const selectDate = useCallback((date: string) => {
    const current = Date.now();
    if (!isValidDashboardDate(date, current)) return;
    setNow(current);
    const nextDay: DaySelection =
      date === today(current) ? { kind: "today" } : { kind: "history", date };
    setReading({ day: nextDay, start: null });
    pushLocation(nextDay.kind === "history" ? nextDay.date : null, null);
  }, []);

  const selectQuarter = useCallback((date: string, startIso: string) => {
    const canonical = canonicalUtcIso(startIso);
    setReading({ day: { kind: "history", date }, start: canonical });
    pushLocation(date, canonical);
  }, []);

  const selectLatest = useCallback(() => {
    setReading({ day: reading.day, start: null });
    pushLocation(reading.day.kind === "history" ? reading.day.date : null, null);
  }, [reading.day]);

  return {
    date: selectedDate(reading.day, now),
    pathname,
    requestedStart: reading.start,
    now,
    selectDate,
    selectQuarter,
    selectLatest,
  };
}
