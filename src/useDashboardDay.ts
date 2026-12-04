import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { today } from "./data";

type DaySelection = { kind: "today" } | { kind: "history"; date: string };

export function selectedDate(selection: DaySelection, now: number): string {
  return selection.kind === "today" ? today(now) : selection.date;
}

export function useDashboardDay() {
  const [selection, setSelection] = useState<DaySelection>({ kind: "today" });
  const [now, setNow] = useState(Date.now);
  const date = selectedDate(selection, now);
  const pendingDate = useRef(date);
  useLayoutEffect(() => {
    pendingDate.current = date;
  }, [date]);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const interval = window.setInterval(update, 30_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  const selectDate = useCallback((date: string) => {
    const current = Date.now();
    const next: DaySelection =
      date === today(current) ? { kind: "today" } : { kind: "history", date };
    pendingDate.current = date;
    setNow(current);
    setSelection(next);
  }, []);
  const getPendingDate = useCallback(() => pendingDate.current, []);
  return { date, now, selectDate, getPendingDate };
}
