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
import { summarize } from "./daySummary";
import { FlowMap } from "./FlowMap";
import { Timeline } from "./Timeline";
import { PriceChart } from "./PriceChart";
import { useDay } from "./useDay";
import { useDashboardDay } from "./useDashboardDay";
import { useDashboardApi } from "./useDashboardApi";
import { earliestDate, readingIndex, shareReadingHref } from "./readingLink";
import {
  dateLabel,
  fallbackInterval,
  fuelSharePercent,
  fullTime,
  intervalLabel,
  generationIntervalLabel,
  fuels,
  latestIndex,
  mwToGw,
  numberLabel,
  observationStatus,
  shiftDate,
  tariffCopy,
  today,
} from "./data";
import type { Point, SourceId, Tariff } from "./data";

function Mix({ point }: { point: Point | undefined }) {
  return (
    <section className="panel mix-panel">
      <div className="panel-heading">
        <div>
          <span className="eyebrow">DANE O PRODUKCJI</span>
          <h2>Produkcja w szczegółach</h2>
        </div>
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
        Magazyny: produkcja elektrowni szczytowo-pompowych i baterii. Pobór na pompowanie:{" "}
        {numberLabel(point?.pumpingMw ?? null, 0)} MW.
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
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (tariff && panel.current) reveal(panel.current, origin ?? null);
  }, [tariff, origin]);
  const copy = tariff ? tariffCopy[tariff] : null;
  const choices: { key: Tariff; label: string }[] = [
    { key: "G11", label: "Stała · G11" },
    { key: "G12", label: "Strefowa · G12/G13" },
    { key: "dynamic", label: "Dynamiczna" },
    { key: "PV", label: "Mam fotowoltaikę" },
  ];
  return (
    <section className="panel tariff-panel" aria-labelledby="tariff-heading">
      <div className="panel-heading">
        <div>
          <span className="eyebrow">A CO Z MOIM RACHUNKIEM?</span>
          <h2 id="tariff-heading">Rynek to nie Twoja faktura.</h2>
        </div>
        <span className="tariff-icon">
          <PlugZap size={25} />
        </span>
      </div>
      <p className="tariff-intro">
        Wybierz swoją sytuację i sprawdź, co te liczby oznaczają dla Ciebie.
      </p>
      <div className="tariff-choices" role="group" aria-label="Rodzaj taryfy">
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
        <h3>{copy?.title ?? "Niska cena rynkowa nie zawsze oznacza tańszy prąd w domu."}</h3>
        <p>
          {copy?.text ??
            "RCE opisuje rynek. O tym, ile płacisz, decydują warunki Twojej umowy, dystrybucja, opłaty i podatki. Nie musisz znać wszystkich pojęć — zacznij od swojej taryfy."}
        </p>
        <span>
          <CircleHelp size={16} />
          {copy?.note ?? "Nazwę taryfy znajdziesz na fakturze za energię."}
        </span>
      </div>
    </section>
  );
}
function Guidance({ point, dispatch }: { point: Point | undefined; dispatch: Dispatch }) {
  const advice = point?.guidance;
  const labels = [
    "Zalecane korzystanie",
    "Zwykłe korzystanie",
    "Zalecane oszczędzanie",
    "Wymagane ograniczenie",
  ];
  return (
    <div className={`guidance guidance-${advice ?? "unknown"}`}>
      <ShieldCheck size={22} />
      <div>
        <b>
          {advice === null || advice === undefined
            ? "Brak wskazania Kompasu dla tego okresu"
            : labels[advice]}
        </b>
        <span>Energetyczny Kompas PSE · wskazanie, nie pomiar ani obietnica oszczędności</span>
      </div>
      <CommandLink
        href={navigation.compass}
        external
        label="Otwórz Energetyczny Kompas PSE"
        command={{ type: "navigate", to: "compass" }}
        dispatch={dispatch}
      >
        <ArrowUpRight size={20} />
      </CommandLink>
    </div>
  );
}
export function App() {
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
  const summary = useMemo(() => (data ? summarize(data.points, now) : null), [data, now]);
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
  const observation = data
    ? observationStatus(latestPoint, date, now)
    : ({ kind: "missing", label: "Brak danych dla wybranego dnia" } as const);
  const statusLabel = fallback?.label ?? observation.label;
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
          const href = action.link === "provider" ? source.url : source.endpoint;
          if (!/^https?:\/\//i.test(href)) return { ok: false, error: "Unsupported source URL" };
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
  const snapshot = useMemo(
    () => ({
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
    [data, date, error, followingLatest, latest, loading, selected, ui],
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
  const sourceIssues = data?.sources.filter((source) => source.error);
  return (
    <>
      <CommandLink
        className="skip-link"
        href={navigation.overview}
        command={{ type: "navigate", to: "overview" }}
        dispatch={dispatch}
      >
        Przejdź do treści
      </CommandLink>
      <header className="site-header">
        <div className="header-inner">
          <CommandLink
            className="brand"
            href={homeHref()}
            label="Prąd Polski — strona główna"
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
          <nav aria-label="Nawigacja główna">
            <CommandLink
              className="nav-active"
              href={navigation.overview}
              command={{ type: "navigate", to: "overview" }}
              dispatch={dispatch}
            >
              Przegląd
            </CommandLink>
            {data && (
              <CommandLink
                href={navigation.stories}
                command={{ type: "navigate", to: "stories" }}
                dispatch={dispatch}
              >
                Podsumowanie dnia
              </CommandLink>
            )}
            <button type="button" data-command="evidence.open" onClick={(event) => evidence(event)}>
              Dane i metodologia <ArrowUpRight size={14} />
            </button>
          </nav>
          <span className="header-country">
            <span className="flag-pl" /> Polska
          </span>
        </div>
      </header>
      <main id="main" className="main" tabIndex={-1}>
        <div className="page-heading">
          <div>
            <div className="breadcrumb">
              POLSKA <span>/</span> SYSTEM ELEKTROENERGETYCZNY
            </div>
            <h1>
              Energia w Polsce<span className="title-period">.</span>
            </h1>
            <p>Produkcja, przepływy i ceny. Zobacz, co dzieje się w naszej sieci.</p>
          </div>
          <div className="date-controls">
            <div className="date-picker">
              <button
                type="button"
                className="icon-button"
                disabled={date <= earliestDate}
                data-command="date.previous"
                onClick={() => dispatch({ type: "date.previous" })}
                aria-label="Poprzedni dzień"
              >
                <ChevronLeft size={18} />
              </button>
              <CalendarDays size={17} />
              <label className="sr-only" htmlFor="selected-date">
                Dzień danych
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
                aria-label="Następny dzień"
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
              Dzisiaj
            </button>
          </div>
        </div>
        <div className="status-strip">
          <div role="status">
            <span className={`status-dot ${statusDotClass}`} />
            <span>{loading && !data ? "Pobieranie danych ze źródeł" : statusLabel}</span>
            {latestPoint && (
              <span className="muted" title={fullTime(latestPoint.end)}>
                · {generationIntervalLabel(latestPoint)}
              </span>
            )}
            {data && !latestPoint && (
              <span className="muted">· Brak zakończonych pomiarów produkcji i popytu</span>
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
            {loading ? "Odświeżanie…" : "Odśwież"}
            <span>co 5 min</span>
          </button>
        </div>
        {error && (
          <div className="error-banner" role="alert">
            <b>Nie udało się odświeżyć danych.</b> {error}
            {data && " Widoczny jest poprzedni zapis dla tego dnia."}
            <button
              type="button"
              data-command="day.retry"
              onClick={() => {
                refreshButton.current?.focus();
                dispatch({ type: "day.retry" });
              }}
            >
              Spróbuj ponownie <ArrowRight size={15} />
            </button>
          </div>
        )}
        {sourceIssues && sourceIssues.length > 0 && (
          <div className="warning-banner" role="status">
            {sourceIssues.length} z 4 źródeł zgłasza problem pobierania lub zapisu. Brakujące
            pomiary pozostają puste.
            <button type="button" data-command="evidence.open" onClick={(event) => evidence(event)}>
              Sprawdź źródła <ArrowUpRight size={14} />
            </button>
          </div>
        )}
        {!data && loading && (
          <div className="loading-state" role="status">
            <span className="loading-orbit">
              <Zap size={32} />
            </span>
            <h2>Łączymy dane polskiej energetyki</h2>
            <p>Pobieramy produkcję, ceny i przepływy z ich źródeł.</p>
            <span>Przy pierwszym otwarciu może to potrwać kilkadziesiąt sekund.</span>
          </div>
        )}
        {data && (
          <>
            <div className="snapshot-heading">
              <span>
                WYBRANY PRZEDZIAŁ <b>{point ? intervalLabel(point) : "—"}</b>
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
                    Udostępnij odczyt <Link2 size={14} />
                  </CommandLink>
                )}
                <button
                  type="button"
                  className="text-link"
                  disabled={startingIndex === null}
                  data-command="interval.latest"
                  onClick={() => dispatch({ type: "interval.latest" })}
                >
                  {fallback?.label ?? "Ostatni pomiar"} <ArrowRight size={14} />
                </button>
              </div>
            </div>
            <div className="stats-grid">
              <Stat
                title="Zapotrzebowanie"
                value={mwToGw(point?.demandMw)}
                digits={2}
                unit="GW"
                detail="Moc pobierana z systemu"
                icon={<Activity size={19} />}
                period={point ? generationIntervalLabel(point) : undefined}
                source="generation"
                onOpen={evidence}
              />
              <Stat
                title="Raportowana produkcja netto"
                value={mwToGw(point?.generationMw)}
                digits={2}
                unit="GW"
                detail={
                  point?.generationMw == null
                    ? "Brak pełnych danych o produkcji"
                    : "Produkcja publiczna · Energy-Charts"
                }
                icon={<Zap size={19} />}
                period={point ? generationIntervalLabel(point) : undefined}
                source="generation"
                onOpen={evidence}
              />
              <Stat
                title="Udział OZE"
                value={point?.renewablePercent ?? null}
                digits={1}
                unit="%"
                detail="W produkcji publicznej · Energy-Charts"
                icon={<Leaf size={19} />}
                tone="renewable"
                period={point ? generationIntervalLabel(point) : undefined}
                source="generation"
                onOpen={evidence}
              />
              <Stat
                title="Rynkowa cena energii"
                value={point?.rcePlnMwh ?? null}
                digits={2}
                unit="zł/MWh"
                detail="RCE · nie cena na rachunku"
                icon={<span className="currency-icon">zł</span>}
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
            <Mix point={point} />
            <div className="data-bar">
              <div>
                <Database size={19} />
                <span>
                  <b>Otwarte źródła. Czytelne zasady.</b>
                  <small>PSE · Energy-Charts / Fraunhofer ISE · ENTSO-E</small>
                </span>
              </div>
              <button
                type="button"
                className="secondary-button"
                data-command="csv.download"
                onClick={() => dispatch({ type: "csv.download" })}
              >
                <ArrowDownToLine size={16} /> Pobierz CSV ze szczegółami
              </button>
              <button
                type="button"
                className="text-link"
                data-command="evidence.open"
                onClick={(event) => evidence(event)}
              >
                Sprawdź metodologię <ArrowUpRight size={15} />
              </button>
            </div>
          </>
        )}
      </main>
      {(data || !loading) && (
        <footer className="footer">
          <span>
            <b>prąd.</b> Polski system, zrozumiale.
          </span>
          <span>Niezależny projekt · Dane wstępne · Czas: Europe/Warsaw</span>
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
