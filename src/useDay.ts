import { useCallback, useEffect, useState } from "react";
import { daySchema } from "./data";
import type { Day } from "./data";

type InitialDayFetch = {
  date: string;
  controller: AbortController;
  promise: Promise<Response>;
};

declare global {
  interface Window {
    __initialDayFetch?: InitialDayFetch;
  }
}

type Result = { key: string; data: Day | null; error: string | null };
export function useDay(date: string) {
  const [result, setResult] = useState<Result | null>(null);
  const [revision, setRevision] = useState(0);
  const key = date + ":" + revision;
  const refresh = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 60_000);
    let active = true;
    let nextPoll: number | undefined;
    const preloaded = window.__initialDayFetch;
    if (preloaded) delete window.__initialDayFetch;
    const usePreloaded = preloaded && preloaded.date === date ? preloaded : null;
    if (preloaded && !usePreloaded) preloaded.controller.abort();
    const onAbort = () => usePreloaded?.controller.abort();
    controller.signal.addEventListener("abort", onAbort, { once: true });
    async function load() {
      let delay = 300_000;
      try {
        const response = usePreloaded
          ? await usePreloaded.promise
          : await fetch("/api/v1/day?date=" + encodeURIComponent(date), {
              signal: controller.signal,
            });
        if (!response.ok)
          throw new Error("Nie udało się pobrać danych. Spróbuj ponownie za chwilę.");
        const json: unknown = await response.json();
        const parsed = daySchema.safeParse(json);
        if (!parsed.success || parsed.data.date !== date)
          throw new Error(
            "Odpowiedź źródła ma nieoczekiwany format. Dane nie zostały wyświetlone.",
          );
        if (parsed.data.sources.some((source) => source.revalidating)) delay = 5_000;
        if (active) setResult({ key, data: parsed.data, error: null });
      } catch (caught) {
        const error =
          caught instanceof Error && caught.name === "AbortError"
            ? "Oczekiwanie na dane trwało zbyt długo. Spróbuj ponownie."
            : caught instanceof Error && caught.name === "Error"
              ? caught.message
              : "Nie udało się pobrać danych. Spróbuj ponownie za chwilę.";
        if (active) setResult((previous) => ({ key, data: previous?.data ?? null, error }));
      } finally {
        window.clearTimeout(timeout);
        if (active) nextPoll = window.setTimeout(refresh, delay);
      }
    }
    void load();
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
      window.clearTimeout(nextPoll);
    };
  }, [date, key, refresh]);
  return {
    data: result?.data?.date === date ? result.data : null,
    loading: result?.key !== key,
    error: result?.key === key ? result.error : null,
    refresh,
  };
}
