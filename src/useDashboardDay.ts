import { useCallback, useEffect, useRef, useState } from "react";
import { today } from "./data";

type DaySelection = { kind: "today" } | { kind: "history"; date: string };

export function selectedDate(selection: DaySelection, now: number): string {
  return selection.kind === "today" ? today(now) : selection.date;
}

export function useDashboardDay() {
  const [selection, setSelection] = useState<DaySelection>({ kind: "today" });
  const pendingSelection = useRef(selection);
  const [now, setNow] = useState(Date.now);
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
    pendingSelection.current = next;
    setNow(current);
    setSelection(next);
  }, []);
  const getPendingDate = useCallback(() => selectedDate(pendingSelection.current, Date.now()), []);
  return { date: selectedDate(selection, now), now, selectDate, getPendingDate };
}
