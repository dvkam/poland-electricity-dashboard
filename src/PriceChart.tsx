import { triggerPoint } from "./triggerMotion";
import type { Dispatch } from "./commands";
import { ArrowUpRight } from "lucide-react";
import { useChartWidth } from "./useChartWidth";
import { HourTicks, QuarterSlider, QuarterTargets } from "./ChartSelection";
import { intervalLabel, numberLabel, priceBounds } from "./data";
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
  const { min, max, low, high } = priceBounds(day.points);
  const y = (value: number) => 135 - ((value - low) / (high - low)) * 112;
  const { ref, width } = useChartWidth<SVGSVGElement>(810);
  const step = (width - 50) / day.points.length;
  const chosen = day.points[selected];
  return (
    <section className="panel price-panel" aria-labelledby="price-heading">
      <div className="panel-heading">
        <h2 id="price-heading" tabIndex={-1}>
          Rynkowa cena energii w zł/MWh
        </h2>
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
          <small>{chosen ? intervalLabel(chosen) : "—"}</small>
        </span>
      </div>
      <svg
        className="price-chart"
        ref={ref}
        viewBox={`0 0 ${width} 169`}
        role="img"
        aria-label="Rynkowa cena energii w zł/MWh. Wybierz kwadrans suwakiem."
        data-command="interval.select"
      >
        <line x1="38" x2={width - 12} y1={y(0)} y2={y(0)} stroke="var(--border-control)" />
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
              fill={
                index === selected
                  ? "var(--measurement-price-selected)"
                  : point.rcePlnMwh < 0
                    ? "var(--measurement-price-negative)"
                    : "var(--measurement-price-bar)"
              }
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
        label="Kwadrans na wykresie RCE"
        points={day.points}
        selected={selected}
        dispatch={dispatch}
      />
      <p className="chart-footnote">
        {min === null
          ? "Brak cen RCE na ten dzień. "
          : chosen?.rcePlnMwh == null && "Brak RCE na ten kwadrans. "}
        PSE podaje RCE bez opłat i podatków. W taryfie dynamicznej sprzedawca może stosować inny
        indeks.
      </p>
    </section>
  );
}
