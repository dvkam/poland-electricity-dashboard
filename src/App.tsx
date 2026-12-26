import {
  useTranslation,
  initialLanguage,
  LanguageContext,
  languageKey,
  type Language,
} from "./language";
import { useLabels } from "./labels";
import { sourceName } from "./sourceText";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Database,
  Leaf,
  Link2,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { reveal, triggerPoint } from "./triggerMotion";
import type { TriggerClick } from "./triggerMotion";
import { downloadCsv } from "./exportDay";
import { Evidence } from "./Evidence";
import { CommandLink } from "./CommandLink";
import { Stat } from "./Stat";
import {
  commandSchema,
  disclosureIds,
  homeHref,
  initialView,
  navigation,
  reduceView,
} from "./commands";
import type { CommandResult, Dispatch, ViewState } from "./commands";
import { DailySummary } from "./DailySummary";
import { summarize, windAndSolar } from "./daySummary";
import { FlowMap } from "./FlowMap";
import { Timeline } from "./Timeline";
import { PriceChart } from "./PriceChart";
import { useDay } from "./useDay";
import { useDashboardDay } from "./useDashboardDay";
import { useDashboardApi } from "./useDashboardApi";
import { earliestDate, readingIndex, shareReadingHref } from "./readingLink";
import {
  fuelSharePercent,
  intervalLabel,
  isPseGeneration,
  sourceReports,
  guidanceHourInterval,
  latestIndex,
  mwToGw,
  shiftDate,
  today,
} from "./data";
import type { Point, SourceId, Tariff } from "./data";

function Mix({ point, pse }: { point: Point | undefined; pse: boolean }) {
  const t = useTranslation();
  const { fuels, numberLabel, generationIntervalLabel } = useLabels(pse);
  return (
    <section className="panel mix-panel">
      <div className="panel-heading">
        <h2>{t("Produkcja według źródeł", "Generation by source")}</h2>
        <span className="small-tag">{point ? generationIntervalLabel(point) : "—"}</span>
      </div>
      <div className="mix-list">
        {fuels.map((fuel) => {
          const value = point?.generation[fuel.key] ?? null;
          const share = fuelSharePercent(value, point?.generationMw);
          return (
            <div className="mix-row" key={fuel.key}>
              <span className="mix-label">
                <i style={{ background: fuel.color }} />
                {fuel.label}
              </span>
              <div className="mix-track">
                <span style={{ width: (share ?? 0) + "%", background: fuel.color }} />
              </div>
              <b>
                {numberLabel(mwToGw(value), 2)} <small>GW</small>
              </b>
              <span className="mix-percent">{numberLabel(share, 1)}%</span>
            </div>
          );
        })}
      </div>
      <p className="chart-footnote">
        {pse ? (
          t(
            "Udziały odnoszą się do wstępnej sumy według paliw. Odpady wliczamy do pozostałych źródeł, jeśli raport je wykazuje. PSE nie wykazuje osobno baterii ani poboru mocy na pompowanie w tym raporcie.",
            "Shares are based on the provisional sum by fuel. Other includes waste when reported. This PSE report gives no separate figures for batteries or power used for pumping.",
          )
        ) : (
          <>
            {t(
              "Magazyny obejmują elektrownie szczytowo-pompowe i baterie, jeśli źródło podaje ich moc.",
              "Storage includes pumped hydro and batteries where the source reports their output.",
            )}{" "}
            {point?.pumpingMw == null
              ? t(
                  "Brak danych o poborze mocy na pompowanie wody.",
                  "No data on power used for pumping.",
                )
              : `${t("Pompy pobierały średnio", "Pumps drew an average of")} ${numberLabel(point.pumpingMw, 0)} MW.`}
          </>
        )}
      </p>
    </section>
  );
}
function TariffCard({
  tariff,
  origin,
  dispatch,
}: {
  tariff: ViewState["tariff"];
  origin: ViewState["origins"]["tariff"];
  dispatch: Dispatch;
}) {
  const t = useTranslation();
  const { tariffCopy } = useLabels();
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (tariff && panel.current) reveal(panel.current, origin ?? null);
  }, [tariff, origin]);
  const copy = tariff ? tariffCopy[tariff] : null;
  const choices: { key: Tariff; label: string }[] = [
    { key: "G11", label: t("G11 · jedna strefa", "G11 · single rate") },
    { key: "G12", label: t("G12/G13 · strefy", "G12/G13 · time of use") },
    { key: "dynamic", label: t("Dynamiczna", "Dynamic") },
    { key: "PV", label: t("Fotowoltaika", "Solar") },
  ];
  return (
    <section className="panel tariff-panel" aria-labelledby="tariff-heading">
      <div className="panel-heading">
        <h2 id="tariff-heading">{t("RCE a rachunek za prąd", "RCE and your electricity bill")}</h2>
        <span className="tariff-icon">
          <PlugZap size={25} />
        </span>
      </div>
      <div
        className="tariff-choices"
        role="group"
        aria-label={t("Taryfa lub rozliczenie fotowoltaiki", "Electricity tariff or solar billing")}
      >
        {choices.map((choice) => (
          <button
            type="button"
            key={choice.key}
            aria-pressed={tariff === choice.key}
            data-command="tariff.select"
            onClick={(event) =>
              dispatch(
                { type: "tariff.select", tariff: choice.key },
                { origin: triggerPoint(event) },
              )
            }
          >
            {choice.label}
          </button>
        ))}
      </div>
      <div className="tariff-explanation" ref={panel} aria-live="polite">
        <h3>{copy?.title ?? t("Co składa się na rachunek?", "What makes up your bill?")}</h3>
        <p>
          {copy?.text ??
            t(
              "Za energię płacisz według umowy ze sprzedawcą. Do tej kwoty dochodzą koszty dystrybucji, inne opłaty i podatki.",
              "Your contract sets the price you pay for electricity. Your bill also includes distribution charges, other fees and taxes.",
            )}
        </p>
        <span>
          <CircleHelp size={16} />
          {copy?.note ??
            t(
              "Grupę taryfową znajdziesz na fakturze za prąd.",
              "Your electricity bill lists your tariff code.",
            )}
        </span>
      </div>
    </section>
  );
}
function Guidance({ point, dispatch }: { point: Point | undefined; dispatch: Dispatch }) {
  const t = useTranslation();
  const advice = point?.guidance;
  const labels = [
    t("Zalecane korzystanie", "Recommended time to use electricity"),
    t("Zwykłe korzystanie", "Normal use"),
    t("Zalecane oszczędzanie", "PSE recommends using less electricity"),
    t("Wymagane ograniczenie", "Reduced use required"),
  ];
  return (
    <div className={`guidance guidance-${advice ?? "unknown"}`}>
      <ShieldCheck size={22} />
      <div>
        <b>
          {advice === null || advice === undefined
            ? t("Brak wskazania na tę godzinę", "No guidance for this hour")
            : labels[advice]}
        </b>
        <span>
          {t("Energetyczny Kompas PSE", "PSE Energy Compass")}
          {point &&
            advice != null &&
            ` · ${t("Prognoza na", "Forecast for")} ${intervalLabel(guidanceHourInterval(point))}`}
        </span>
      </div>
      <CommandLink
        href={navigation.compass}
        external
        label={t("Otwórz Energetyczny Kompas PSE", "Open the PSE Energy Compass")}
        command={{ type: "navigate", to: "compass" }}
        dispatch={dispatch}
      >
        <ArrowUpRight size={20} />
      </CommandLink>
    </div>
  );
}
export function App() {
  const [language, setLanguage] = useState(initialLanguage);
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.title =
      language === "pl"
        ? "Prąd Polski | Produkcja energii, zapotrzebowanie i ceny RCE"
        : "Prąd Polski | Electricity generation, demand and RCE prices in Poland";
  }, [language]);
  return (
    <LanguageContext value={language}>
      <Dashboard language={language} setLanguage={setLanguage} />
    </LanguageContext>
  );
}
function Dashboard({
  language,
  setLanguage,
}: {
  language: Language;
  setLanguage: (next: Language) => void;
}) {
  const t = useTranslation();
  const { date, now, reading, preview, setPreview, selectReading, getPendingDate } =
    useDashboardDay();
  const currentDate = today(now);
  const dateField = useRef<HTMLInputElement>(null);
  const typingDate = useRef(false);
  const refreshButton = useRef<HTMLButtonElement>(null);
  // Let the native editor keep partially typed years until the date is valid.
  useLayoutEffect(() => {
    if (dateField.current) dateField.current.value = date;
  }, [date]);
  const [presentation, setPresentation] = useState({ date, ui: initialView });
  const { ui } = presentation;
  const evidenceOpener = useRef<HTMLButtonElement | null>(null);
  const restoreEvidenceFocus = useCallback(() => {
    evidenceOpener.current?.focus({ preventScroll: true });
    evidenceOpener.current = null;
  }, []);
  const { data, error, loading, refresh } = useDay(date);
  const pse = data?.sources.some(isPseGeneration) ?? false;
  const { fullTime, dateLabel, generationIntervalLabel, observationStatus, fallbackInterval } =
    useLabels(pse);
  useLayoutEffect(() => {
    const providers = pse ? "PSE" : t("PSE i Energy-Charts", "PSE and Energy-Charts");
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute(
        "content",
        t(
          `Produkcja energii elektrycznej w Polsce, zapotrzebowanie, przepływy na granicach i ceny RCE. Dane ${providers} od 14 czerwca 2024 r.`,
          `Explore Poland’s electricity generation, demand, cross-border flows and RCE prices. ${providers} data since 14 June 2024.`,
        ),
      );
  }, [pse, t]);
  const summary = useMemo(
    () => (data ? summarize(data.points, now, t, pse) : null),
    [data, now, t, pse],
  );
  const availableDisclosures = useMemo(
    () => ({
      borders: summary !== null,
      coverage: summary !== null,
      solar: (summary?.peaks.length ?? 0) > 1,
      renewables: (summary?.contributors.length ?? 0) > 1,
      prices: (summary?.minima.length ?? 0) > 1,
    }),
    [summary],
  );
  if (presentation.date !== date) {
    setPresentation({ date, ui: { ...initialView, evidence: ui.evidence } });
  } else {
    const unavailable = disclosureIds.filter(
      (id) => ui.disclosures[id] && !availableDisclosures[id],
    );
    if (unavailable.length) {
      const disclosures = { ...ui.disclosures };
      for (const id of unavailable) disclosures[id] = false;
      setPresentation({ date, ui: { ...ui, disclosures } });
    }
  }
  const latest = data ? latestIndex(data.points, now) : null;
  const fallback = data && latest === null ? fallbackInterval(data.points, now) : null;
  const startingIndex = latest ?? fallback?.index ?? null;
  const selection = data
    ? readingIndex(data.points, preview?.date === date ? preview.start : (reading?.start ?? null))
    : null;
  const selected = selection ?? startingIndex ?? 0;
  const point = data?.points[selected];
  const shareHref = point ? shareReadingHref(new URL(window.location.href), date, point) : null;
  const latestPoint = latest === null ? undefined : data?.points[latest];
  const observation = observationStatus(latestPoint, date, now);
  const statusDotClass = observation.kind === "delayed" ? "delayed" : !latestPoint ? "missing" : "";
  const dispatch = useCallback<Dispatch>(
    (input, options) => {
      const parsed = commandSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "Invalid dashboard command" };
      const action = parsed.data;
      function changeDate(value: string): CommandResult {
        const currentDay = today();
        if (value < earliestDate || value > currentDay) {
          return { ok: false, error: "Date is outside the available range" };
        }
        selectReading(value === currentDay ? null : { date: value, start: null });
        return { ok: true };
      }
      switch (action.type) {
        case "language.set":
          setLanguage(action.language);
          try {
            localStorage.setItem(languageKey, action.language);
          } catch {
            // This session still works if browser storage is disabled.
          }
          break;
        case "date.set":
          return changeDate(action.date);
        case "date.previous":
          return changeDate(shiftDate(getPendingDate(), -1));
        case "date.next":
          return changeDate(shiftDate(getPendingDate(), 1));
        case "date.today":
          return changeDate(today());
        case "day.refresh":
          if (loading) return { ok: false, error: "Day data is already loading" };
          refresh();
          break;
        case "day.retry":
          if (!error) return { ok: false, error: "There is no failed request to retry" };
          refresh();
          break;
        case "interval.preview":
        case "interval.select": {
          const target = data?.points[action.index];
          if (!target || getPendingDate() !== date) {
            return { ok: false, error: "Quarter is outside the loaded day" };
          }
          if (action.type === "interval.preview") {
            setPreview({ date, start: target.start }, options?.onPreviewEnd);
            break;
          }
          selectReading(
            { date, start: new Date(target.start).toISOString() },
            action.index === (startingIndex ?? 0),
          );
          if (action.focus) {
            document
              .getElementById(action.focus === "timeline" ? "timeline-slider" : "price-heading")
              ?.focus();
          }
          break;
        }
        case "interval.cancel":
          setPreview(null);
          break;
        case "interval.latest":
          if (startingIndex === null || getPendingDate() !== date)
            return { ok: false, error: "No available interval" };
          selectReading(date === today() ? null : { date, start: null });
          break;
        case "interval.share":
          if (!shareHref || getPendingDate() !== date)
            return { ok: false, error: "No loaded reading to share" };
          window.open(shareHref, "_blank", "noreferrer");
          break;
        case "csv.download":
          if (!data) return { ok: false, error: "No loaded day to export" };
          downloadCsv(data);
          break;
        case "navigate": {
          if (action.to === "stories" && !data) {
            return { ok: false, error: "Day summary is not available" };
          }
          const href = action.to === "home" ? homeHref() : navigation[action.to];
          if (action.to === "compass" || action.newTab) window.open(href, "_blank", "noreferrer");
          else window.location.assign(href);
          break;
        }
        case "source.open": {
          const source = data?.sources.find((entry) => entry.id === action.source);
          if (!source) return { ok: false, error: "Source is not available" };
          const href =
            action.link === "provider"
              ? source.url
              : action.link === "demand"
                ? isPseGeneration(source) && source.demandEndpoint
                : source.endpoint;
          if (!href || !/^https?:\/\//i.test(href))
            return { ok: false, error: "Unsupported source URL" };
          window.open(href, "_blank", "noreferrer");
          break;
        }
        case "disclosure.set":
        case "timeline.view":
        case "tariff.select":
        case "evidence.open":
        case "evidence.close":
          if (action.type === "disclosure.set" && !availableDisclosures[action.id]) {
            return { ok: false, error: "Disclosure is not available" };
          }
          if (action.type === "evidence.open" && options?.trigger) {
            evidenceOpener.current = options.trigger;
          }
          setPresentation((state) => ({
            ...state,
            ui: reduceView(state.ui, action, options?.origin ?? null),
          }));
      }
      return { ok: true };
    },
    [
      setLanguage,
      availableDisclosures,
      data,
      date,
      error,
      getPendingDate,
      loading,
      refresh,
      selectReading,
      setPreview,
      shareHref,
      startingIndex,
    ],
  );
  const followingLatest = selection === null;
  const period = point ? generationIntervalLabel(point) : undefined;
  const lastReading = (latestReading: Pick<Point, "start" | "end"> | undefined) =>
    followingLatest && latestReading
      ? `${t("Ostatni odczyt", "Latest reading")} · ${intervalLabel(latestReading)}`
      : undefined;
  const snapshot = useMemo(
    () => ({
      language,
      date,
      loading,
      error,
      intervalCount: data?.points.length ?? 0,
      selectedInterval: data ? selected : null,
      latestInterval: latest,
      followingLatest,
      view: ui.view,
      tariff: ui.tariff,
      disclosures: ui.disclosures,
      evidence: ui.evidence
        ? { source: ui.evidence.mode === "source" ? ui.evidence.source : null }
        : null,
    }),
    [data, language, date, error, followingLatest, latest, loading, selected, ui],
  );
  useDashboardApi(dispatch, snapshot);
  function evidence(event: TriggerClick, source?: SourceId) {
    dispatch(
      { type: "evidence.open", source },
      { origin: triggerPoint(event), trigger: event.currentTarget },
    );
  }
  function commitDate(input: HTMLInputElement) {
    if (!input.value || !input.validity.valid) input.value = date;
    else if (input.value !== date) dispatch({ type: "date.set", date: input.value });
  }
  const sourceIssues = data?.sources.flatMap((source) =>
    sourceReports(source)
      .filter((report) => report.error)
      .map((report) => {
        if (!isPseGeneration(source)) return t(source.name, sourceName(source));
        return report.endpoint === source.demandEndpoint
          ? t("PSE · zapotrzebowanie", "PSE · demand")
          : t("PSE · produkcja według paliw", "PSE · generation by fuel");
      }),
  );
  return (
    <>
      <CommandLink
        className="skip-link"
        href={navigation.overview}
        command={{ type: "navigate", to: "overview" }}
        dispatch={dispatch}
      >
        {t("Przejdź do treści", "Skip to content")}
      </CommandLink>
      <header className="site-header">
        <div className="header-inner">
          <CommandLink
            className="brand"
            href={homeHref()}
            label={t("Prąd Polski, strona główna", "Prąd Polski, home")}
            command={{ type: "navigate", to: "home" }}
            dispatch={dispatch}
          >
            <span className="brand-mark">
              <Zap size={25} strokeWidth={2.5} />
            </span>
            <span>
              prąd<span className="brand-period">.</span>
              <small>POLSKI</small>
            </span>
          </CommandLink>
          <nav aria-label={t("Nawigacja główna", "Main navigation")}>
            <CommandLink
              className="nav-active"
              href={navigation.overview}
              command={{ type: "navigate", to: "overview" }}
              dispatch={dispatch}
            >
              {t("Przegląd", "Overview")}
            </CommandLink>
            {data && (
              <CommandLink
                href={navigation.stories}
                command={{ type: "navigate", to: "stories" }}
                dispatch={dispatch}
              >
                {t("Podsumowanie dnia", "Daily summary")}
              </CommandLink>
            )}
            <button type="button" data-command="evidence.open" onClick={(event) => evidence(event)}>
              {t("Dane i metodologia", "Data and methodology")} <ArrowUpRight size={14} />
            </button>
          </nav>
          <button
            type="button"
            className="language-toggle"
            data-command="language.set"
            lang={t("en", "pl")}
            aria-label={t("EN · Switch to English", "PL · Przełącz na polski")}
            onClick={() =>
              dispatch({ type: "language.set", language: language === "pl" ? "en" : "pl" })
            }
          >
            {t("EN", "PL")}
          </button>
        </div>
      </header>
      <main id="main" className="main" tabIndex={-1}>
        <div className="page-heading">
          <h1>{t("Energia elektryczna w Polsce", "Electricity in Poland")}</h1>
          <div className="date-controls">
            <div className="date-picker">
              <button
                type="button"
                className="icon-button"
                disabled={date <= earliestDate}
                data-command="date.previous"
                onClick={() => dispatch({ type: "date.previous" })}
                aria-label={t("Poprzedni dzień", "Previous day")}
              >
                <ChevronLeft size={18} />
              </button>
              <CalendarDays size={17} />
              <label className="sr-only" htmlFor="selected-date">
                {t("Dzień danych", "Reading date")}
              </label>
              <input
                ref={dateField}
                id="selected-date"
                type="date"
                min={earliestDate}
                max={currentDate}
                defaultValue={date}
                data-command="date.set"
                onKeyDown={(event) => {
                  const { key, altKey } = event;
                  if (key === "Enter") {
                    typingDate.current = false;
                    commitDate(event.currentTarget);
                  } else if (key === " " || key === "F4" || (altKey && key === "ArrowDown")) {
                    // A selection from the native calendar commits immediately.
                    typingDate.current = false;
                  } else if (/^[0-9]$/.test(key) || key === "ArrowUp" || key === "ArrowDown") {
                    typingDate.current = true;
                  }
                }}
                onPointerDown={() => {
                  typingDate.current = false;
                }}
                onChange={(event) => {
                  if (!typingDate.current) commitDate(event.currentTarget);
                }}
                onBlur={(event) => {
                  typingDate.current = false;
                  commitDate(event.currentTarget);
                }}
              />
              <button
                type="button"
                className="icon-button"
                disabled={date >= currentDate}
                data-command="date.next"
                onClick={() => dispatch({ type: "date.next" })}
                aria-label={t("Następny dzień", "Next day")}
              >
                <ChevronRight size={18} />
              </button>
            </div>
            <button
              type="button"
              className="today-button"
              data-command="date.today"
              onClick={() => dispatch({ type: "date.today" })}
            >
              {t("Dzisiaj", "Today")}
            </button>
          </div>
        </div>
        <div className="status-strip">
          <div role="status">
            {data && <span className={`status-dot ${statusDotClass}`} />}
            {latestPoint ? (
              <>
                <span>{observation.label} ·</span>
                <span className="muted" title={fullTime(latestPoint.end)}>
                  {generationIntervalLabel(latestPoint)}
                </span>
              </>
            ) : (
              data && (
                <>
                  <span>
                    {t(
                      "Brak zakończonych pomiarów produkcji i zapotrzebowania.",
                      "No completed generation or demand readings.",
                    )}
                  </span>
                  {fallback && <span className="muted">{fallback.label}</span>}
                </>
              )
            )}
          </div>
          <button
            ref={refreshButton}
            type="button"
            className="refresh-button"
            aria-disabled={loading}
            data-command="day.refresh"
            onClick={() => dispatch({ type: "day.refresh" })}
          >
            <RefreshCw size={14} className={loading ? "spin" : ""} />
            {loading && data ? t("Odświeżanie…", "Refreshing…") : t("Odśwież", "Refresh")}
            {data && (
              <span>
                {t("Automatycznie co", "Automatically every")}{" "}
                {!error && data.sources.some((source) => source.revalidating) ? "5 s" : "5 min"}
              </span>
            )}
          </button>
        </div>
        {error && (
          <div className="error-banner" role="alert">
            <b>{error}</b>
            {data &&
              t(
                " Pokazujemy poprzednie dane z tego dnia.",
                " Showing the previous readings for this date.",
              )}
            <button
              type="button"
              data-command="day.retry"
              onClick={() => {
                refreshButton.current?.focus();
                dispatch({ type: "day.retry" });
              }}
            >
              {t("Spróbuj ponownie", "Try again")} <ArrowRight size={15} />
            </button>
          </div>
        )}
        {sourceIssues && sourceIssues.length > 0 && (
          <div className="warning-banner" role="status">
            {t("Błąd pobierania lub zapisu danych:", "Could not fetch or save data from:")}{" "}
            {sourceIssues.join(", ")}.
            <button type="button" data-command="evidence.open" onClick={(event) => evidence(event)}>
              {t("Sprawdź źródła", "Check sources")} <ArrowUpRight size={14} />
            </button>
          </div>
        )}
        {!data && loading && (
          <div className="loading-state" role="status">
            <span className="loading-orbit">
              <Zap size={32} />
            </span>
            <h2>
              {t("Pobieranie danych za", "Loading data for")} {dateLabel(date)}
            </h2>
            <span>
              {t(
                "Pierwsze pobranie może potrwać kilkadziesiąt sekund.",
                "The first request can take up to a minute.",
              )}
            </span>
          </div>
        )}
        {data && (
          <>
            <div className="snapshot-heading">
              <span>
                {t("Wybrany kwadrans", "Selected interval")}{" "}
                <b>{point ? intervalLabel(point) : "—"}</b>
                <span className="snapshot-date">{dateLabel(date)}</span>
              </span>
              <div className="snapshot-actions">
                {shareHref && (
                  <CommandLink
                    className="text-link"
                    href={shareHref}
                    command={{ type: "interval.share" }}
                    dispatch={dispatch}
                    external
                  >
                    {t("Udostępnij odczyt", "Share reading")} <Link2 size={14} />
                  </CommandLink>
                )}
                <button
                  type="button"
                  className="text-link"
                  disabled={startingIndex === null}
                  data-command="interval.latest"
                  onClick={() => dispatch({ type: "interval.latest" })}
                >
                  {fallback?.label ?? t("Ostatni pomiar", "Latest reading")}{" "}
                  <ArrowRight size={14} />
                </button>
              </div>
            </div>
            <div className="stats-grid">
              <Stat
                title={t("Zapotrzebowanie", "Demand")}
                value={mwToGw(point?.demandMw)}
                digits={2}
                unit="GW"
                detail={
                  pse
                    ? point?.demandMw == null
                      ? t("Brak odczytu PSE w tym kwadransie", "No PSE reading for this interval")
                      : t("Zapotrzebowanie krajowe", "National demand")
                    : t("Moc pobierana z sieci", "Power drawn from the grid")
                }
                icon={<Activity size={19} />}
                period={
                  pse && point?.demandMw == null ? lastReading(summary?.demand?.latest) : period
                }
                source="generation"
                onOpen={evidence}
              />
              <Stat
                title={
                  pse
                    ? t("Produkcja według paliw", "Generation by fuel")
                    : t("Produkcja netto", "Net generation")
                }
                value={mwToGw(point?.generationMw)}
                digits={2}
                unit="GW"
                detail={
                  pse
                    ? point?.generationMw == null
                      ? t("Brak pełnych danych PSE", "Incomplete PSE data")
                      : t("Wstępna suma", "Provisional sum")
                    : point?.generationStart && point.generationMw === null
                      ? t("Brak pełnych danych o produkcji", "Incomplete generation data")
                      : t(
                          "Produkcja publiczna · Energy-Charts",
                          "Public generation · Energy-Charts",
                        )
                }
                icon={<Zap size={19} />}
                period={
                  pse && point?.generationMw == null
                    ? lastReading(summary?.generation.latest)
                    : period
                }
                source="generation"
                onOpen={evidence}
              />
              <Stat
                title={
                  pse ? t("Wiatr i słońce", "Wind and solar") : t("Udział OZE", "Renewable share")
                }
                value={pse ? mwToGw(windAndSolar(point)) : (point?.renewablePercent ?? null)}
                digits={pse ? 2 : 1}
                unit={pse ? "GW" : "%"}
                detail={
                  pse
                    ? t("Łączna moc", "Combined output")
                    : t("W produkcji netto · Energy-Charts", "Of net generation · Energy-Charts")
                }
                icon={<Leaf size={19} />}
                tone="renewable"
                period={period}
                source="generation"
                onOpen={evidence}
              />
              <Stat
                title={t("Rynkowa cena energii", "Market price")}
                value={point?.rcePlnMwh ?? null}
                digits={2}
                unit={t("zł/MWh", "PLN/MWh")}
                detail={t("RCE · bez opłat i podatków", "RCE · excludes fees and taxes")}
                icon={
                  <span className="currency-icon" aria-hidden="true">
                    {t("zł", "PLN")}
                  </span>
                }
                source="prices"
                onOpen={evidence}
              />
            </div>
            <div className="primary-grid">
              <Timeline
                day={data}
                selected={selected}
                view={ui.view}
                origin={ui.origins.timeline}
                dispatch={dispatch}
              />
              <FlowMap point={point} ui={ui} dispatch={dispatch} />
            </div>
            <Guidance point={point} dispatch={dispatch} />
            {summary && (
              <DailySummary
                key={data.date}
                day={data}
                summary={summary}
                ui={ui}
                dispatch={dispatch}
              />
            )}
            <div className="secondary-grid">
              <PriceChart day={data} selected={selected} dispatch={dispatch} />
              <TariffCard tariff={ui.tariff} origin={ui.origins.tariff} dispatch={dispatch} />
            </div>
            <Mix point={point} pse={pse} />
            <div className="data-bar">
              <div>
                <Database size={19} />
                <span>
                  <b>
                    {t("Dane za", "Data for")} {dateLabel(date)}
                  </b>
                  <small>
                    {pse
                      ? "Polskie Sieci Elektroenergetyczne (PSE)"
                      : "PSE · Energy-Charts · Fraunhofer ISE · ENTSO-E"}
                  </small>
                </span>
              </div>
              <button
                type="button"
                className="secondary-button"
                data-command="csv.download"
                onClick={() => dispatch({ type: "csv.download" })}
              >
                <ArrowDownToLine size={16} /> {t("Pobierz CSV", "Download CSV")}
              </button>
              <button
                type="button"
                className="text-link"
                data-command="evidence.open"
                onClick={(event) => evidence(event)}
              >
                {t("Sprawdź metodologię", "View methodology")} <ArrowUpRight size={15} />
              </button>
            </div>
          </>
        )}
      </main>
      {(data || !loading) && (
        <footer className="footer">
          <span>{t("Prąd Polski · Niezależny projekt", "Prąd Polski · Independent project")}</span>
          <span>{t("Dane wstępne · Czas polski", "Preliminary data · Warsaw time")}</span>
        </footer>
      )}
      <Evidence
        request={ui.evidence}
        day={data}
        point={point}
        dispatch={dispatch}
        restoreFocus={restoreEvidenceFocus}
      />
    </>
  );
}
