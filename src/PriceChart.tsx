import { triggerPoint } from "./triggerMotion";
import type { Dispatch } from "./commands";
import { ArrowUpRight } from "lucide-react";
import { useChartWidth } from "./useChartWidth";
import { HourTicks, QuarterSlider, QuarterTargets } from "./ChartSelection";
import { intervalLabel, numberLabel } from "./data";
import type { Day } from "./data";
export function PriceChart({
  day,
  selected,
  dispatch,
}: {
  day: Day;
  selected: number;
  dispatch: Dispatch;
}) {
  const valid = day.points.flatMap((point) => (point.rcePlnMwh === null ? [] : [point.rcePlnMwh]));
  const min = valid.length ? Math.min(...valid) : null;
  const max = valid.length ? Math.max(...valid) : null;
  const low = Math.min(0, min ?? 0);
  const high = Math.max(100, max ?? 100);
  const y = (value: number) => 135 - ((value - low) / (high - low)) * 112;
  const { ref, width } = useChartWidth<SVGSVGElement>(810);
  const step = (width - 50) / day.points.length;
  const chosen = day.points[selected];
  return (
    <section className="panel price-panel" aria-labelledby="price-heading">
      <div className="panel-heading">
        <div>
          <span className="eyebrow">CENA RYNKOWA · PLN/MWh</span>
          <h2 id="price-heading" tabIndex={-1}>
            Ile kosztuje energia na rynku?
          </h2>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Źródło i definicja RCE"
          data-command="evidence.open"
          onClick={(event) =>
            dispatch(
              { type: "evidence.open", source: "prices" },
              { origin: triggerPoint(event), trigger: event.currentTarget },
            )
          }
        >
          <ArrowUpRight size={19} />
        </button>
      </div>
      <div className="price-range">
        <span>
          Minimum <b>{numberLabel(min, 2)}</b>
        </span>
        <span>
          Maksimum <b>{numberLabel(max, 2)}</b>
        </span>
        <span className="price-selected">
          {numberLabel(chosen?.rcePlnMwh ?? null, 2)}{" "}
          <small>Wybrany kwadrans: {chosen ? intervalLabel(chosen) : "—"}</small>
        </span>
      </div>
      <svg
        className="price-chart"
        ref={ref}
        viewBox={`0 0 ${width} 169`}
        role="img"
        aria-label="Rynkowa Cena Energii dla wybranego dnia. Wybierz kwadrans suwakiem poniżej."
        data-command="interval.select"
      >
        <line x1="38" x2={width - 12} y1={y(0)} y2={y(0)} stroke="#dce2e8" />
        <text x="30" y={y(0) + 4} textAnchor="end" className="axis-label">
          0
        </text>
        {day.points.map((point, index) =>
          point.rcePlnMwh === null ? null : (
            <rect
              key={point.start}
              x={38 + index * step + step * 0.15}
              y={Math.min(y(0), y(point.rcePlnMwh))}
              width={step * 0.7}
              height={Math.max(1, Math.abs(y(point.rcePlnMwh) - y(0)))}
              rx="1"
              fill={index === selected ? "#cf3346" : point.rcePlnMwh < 0 ? "#3f9b8f" : "#eeb5ba"}
            />
          ),
        )}
        <HourTicks points={day.points} left={38} step={step} y={161} />
        <QuarterTargets
          points={day.points}
          left={38}
          top={0}
          step={step}
          height={149}
          dispatch={dispatch}
        />
      </svg>
      <QuarterSlider
        id="price-slider"
        label="Kwadrans ceny RCE"
        points={day.points}
        selected={selected}
        dispatch={dispatch}
      />
      <p className="chart-footnote">
        Wybierz kwadrans na wykresie lub suwakiem. Wskaźnik RCE publikowany przez PSE nie jest pełną
        ceną na rachunku ani indeksem każdej oferty dynamicznej.
      </p>
    </section>
  );
}
