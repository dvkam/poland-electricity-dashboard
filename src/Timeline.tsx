import { useTranslation } from "./language";
import { useLabels } from "./labels";
import { useLayoutEffect, useMemo } from "react";
import { reveal, triggerPoint } from "./triggerMotion";
import type { Dispatch, ViewState } from "./commands";
import { ChartNoAxesCombined } from "lucide-react";
import { useChartWidth } from "./useChartWidth";
import { HourTicks, QuarterSlider, QuarterTargets } from "./ChartSelection";
import { generationIntervalMinutes, isPseGeneration, mwToGw, timelineCeilingMw } from "./data";
import type { Day } from "./data";

const polishAxis = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 });
const englishAxis = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });

type Props = {
  day: Day;
  selected: number;
  view: ViewState["view"];
  origin: ViewState["origins"]["timeline"];
  dispatch: Dispatch;
};
export function Timeline({ day, selected, view, origin, dispatch }: Props) {
  const t = useTranslation();
  const { fuels, generationIntervalLabel } = useLabels(day.sources.some(isPseGeneration));
  const axisNumber = t(polishAxis, englishAxis);
  const points = day.points;
  const chosen = points[selected];
  const { ref, width } = useChartWidth<HTMLDivElement>(900);
  useLayoutEffect(() => {
    if (ref.current) reveal(ref.current, origin ?? null);
  }, [ref, view, origin]);
  const height = 252;
  const demandColor = "var(--measurement-demand)";
  const left = 54;
  const right = 14;
  const top = 36;
  const bottom = 32;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const { ceiling, step, fuelPaths, missingPath, demandSegments } = useMemo(() => {
    const nextCeiling = timelineCeilingMw(points);
    const nextStep = plotWidth / points.length;
    const toY = (value: number) => top + plotHeight - (value / nextCeiling) * plotHeight;
    const barWidth = (nextStep + 0.3).toFixed(2);
    const missingWidth = nextStep.toFixed(2);
    const plotHeightFixed = plotHeight.toFixed(2);
    const nextFuelPaths: string[] = fuels.map(() => "");
    let nextMissingPath = "";
    if (view === "mix") {
      points.forEach((point, index) => {
        const x = (left + index * nextStep).toFixed(2);
        if (point.generationMw === null) {
          nextMissingPath += `M${x},${top}h${missingWidth}v${plotHeightFixed}h-${missingWidth}Z`;
          return;
        }
        let base = 0;
        fuels.forEach((fuel, fuelIndex) => {
          const value = point.generation[fuel.key] ?? 0;
          base += value;
          if (value <= 0) return;
          const rectY = toY(base).toFixed(2);
          const rectH = ((value / nextCeiling) * plotHeight).toFixed(2);
          nextFuelPaths[fuelIndex] += `M${x},${rectY}h${barWidth}v${rectH}h-${barWidth}Z`;
        });
      });
    }
    const nextDemandSegments: string[] = [];
    let current = "";
    points.forEach((point, index) => {
      if (point.demandMw === null) {
        if (current) nextDemandSegments.push(current);
        current = "";
      } else {
        current += (current ? " L" : "M") + (left + index * nextStep) + "," + toY(point.demandMw);
        current += " L" + (left + (index + 1) * nextStep) + "," + toY(point.demandMw);
      }
    });
    if (current) nextDemandSegments.push(current);
    return {
      ceiling: nextCeiling,
      step: nextStep,
      fuelPaths: nextFuelPaths,
      missingPath: nextMissingPath,
      demandSegments: nextDemandSegments,
    };
  }, [points, plotWidth, plotHeight, view, fuels]);
  const y = (value: number) => top + plotHeight - (value / ceiling) * plotHeight;
  return (
    <section className="panel timeline-panel" aria-labelledby="timeline-heading">
      <div className="panel-heading">
        <h2 id="timeline-heading">{t("Produkcja i zapotrzebowanie", "Generation and demand")}</h2>
        <ChartNoAxesCombined size={21} className="muted" />
      </div>
      <div className="chart-toolbar">
        <div className="segmented" role="group" aria-label={t("Widok wykresu", "Chart view")}>
          <button
            type="button"
            aria-pressed={view === "mix"}
            data-command="timeline.view"
            onClick={(event) =>
              dispatch({ type: "timeline.view", view: "mix" }, { origin: triggerPoint(event) })
            }
          >
            {t("Produkcja", "Generation")}
          </button>
          <button
            type="button"
            aria-pressed={view === "demand"}
            data-command="timeline.view"
            onClick={(event) =>
              dispatch({ type: "timeline.view", view: "demand" }, { origin: triggerPoint(event) })
            }
          >
            {t("Zapotrzebowanie", "Demand")}
          </button>
        </div>
        <span className="interval-label">{chosen ? generationIntervalLabel(chosen) : "—"}</span>
      </div>
      <div className="chart-container" ref={ref}>
        <svg
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={
            view === "mix"
              ? t(
                  "Wykres produkcji i zapotrzebowania. Wybierz kwadrans suwakiem poniżej.",
                  "Generation and demand. Use the slider below to select a 15-minute interval.",
                )
              : t(
                  "Wykres zapotrzebowania. Wybierz kwadrans suwakiem poniżej.",
                  "Demand. Use the slider below to select a 15-minute interval.",
                )
          }
          data-command="interval.select"
        >
          <defs>
            <pattern id="no-data" width="5" height="5" patternUnits="userSpaceOnUse">
              <path d="M0 5L5 0" stroke="#dde2e8" strokeWidth="1" />
            </pattern>
          </defs>
          {[0, 1, 2, 3, 4].map((tick) => {
            const value = (ceiling * tick) / 4;
            return (
              <g key={tick}>
                <line x1={left} x2={width - right} y1={y(value)} y2={y(value)} stroke="#edf0f3" />
                <text x={left - 10} y={y(value) + 4} textAnchor="end" className="axis-label">
                  {axisNumber.format(mwToGw(value)!)}
                </text>
              </g>
            );
          })}
          <text x={left - 10} y={17} textAnchor="end" className="axis-label">
            GW
          </text>
          {view === "mix" && missingPath && (
            <path d={missingPath} fill="url(#no-data)" opacity={0.5} />
          )}
          {view === "mix" &&
            fuels.map((fuel, fuelIndex) => {
              const d = fuelPaths[fuelIndex];
              return d ? <path key={fuel.key} d={d} fill={fuel.color} /> : null;
            })}
          {demandSegments.map((path) => (
            <path
              key={path}
              d={path}
              fill="none"
              stroke={view === "mix" ? "var(--measurement-demand-mix)" : demandColor}
              strokeWidth={view === "mix" ? 2 : 3}
              strokeDasharray={view === "mix" ? "5 4" : undefined}
            />
          ))}
          <line
            x1={left + (selected + 0.5) * step}
            x2={left + (selected + 0.5) * step}
            y1={top}
            y2={y(0)}
            stroke="var(--measurement-selection)"
            strokeWidth={1.5}
          />
          {chosen?.demandMw !== null && chosen?.demandMw !== undefined && (
            <circle
              cx={left + (selected + 0.5) * step}
              cy={y(chosen.demandMw)}
              r={4}
              fill="var(--measurement-demand)"
              stroke="white"
              strokeWidth={2}
            />
          )}
          <HourTicks points={points} left={left} step={step} y={height - 8} />
          <QuarterTargets
            points={points}
            left={left}
            top={top}
            step={step}
            height={plotHeight}
            dispatch={dispatch}
          />
        </svg>
      </div>
      <QuarterSlider
        id="timeline-slider"
        label={t("Wybierz kwadrans", "Select a 15-minute interval")}
        points={points}
        selected={selected}
        dispatch={dispatch}
      />
      <div className="chart-legend">
        {view === "mix" &&
          fuels.map((fuel) => (
            <span key={fuel.key}>
              <i style={{ background: fuel.color }} />
              {fuel.short}
            </span>
          ))}
        <span>
          {view === "mix" ? (
            <i className="dashed" />
          ) : (
            <i className="solid" style={{ background: demandColor }} />
          )}
          {t("Zapotrzebowanie", "Demand")}
        </span>
      </div>
      <div className="chart-footnote">
        {t(
          "Wybierz kwadrans na wykresie lub suwakiem.",
          "Select a 15-minute interval on the chart or with the slider.",
        )}{" "}
        {chosen &&
          generationIntervalMinutes(chosen) === 60 &&
          t(
            "Średnia godzinowa obejmuje cztery kwadranse. ",
            "Hourly averages span four intervals. ",
          )}
        {view === "mix" &&
          missingPath &&
          t(
            "Kreskowanie oznacza brak danych o produkcji. ",
            "Hatching marks missing generation data. ",
          )}
        {points.some((point) => point.demandMw === null) &&
          t(
            "Przerwy w linii oznaczają brak danych o zapotrzebowaniu.",
            "Gaps in the line indicate missing demand readings.",
          )}
      </div>
    </section>
  );
}
