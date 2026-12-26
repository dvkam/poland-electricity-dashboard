import { useTranslation } from "./language";
import { useLabels } from "./labels";
import { triggerPoint } from "./triggerMotion";
import type { Dispatch } from "./commands";
import { ArrowUpRight } from "lucide-react";
import { useChartWidth } from "./useChartWidth";
import { HourTicks, QuarterSlider, QuarterTargets } from "./ChartSelection";
import { intervalLabel, priceBounds } from "./data";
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
  const t = useTranslation();
  const { numberLabel } = useLabels();
  const { min, max, low, high } = priceBounds(day.points);
  const y = (value: number) => 135 - ((value - low) / (high - low)) * 112;
  const { ref, width } = useChartWidth<SVGSVGElement>(810);
  const step = (width - 50) / day.points.length;
  const chosen = day.points[selected];
  const height = 169;
  return (
    <section className="panel price-panel" aria-labelledby="price-heading">
      <div className="panel-heading">
        <h2 id="price-heading" tabIndex={-1}>
          {t("Rynkowa cena energii w zł/MWh", "Market price in PLN/MWh")}
        </h2>
        <button
          type="button"
          className="icon-button"
          aria-label={t("Źródło i definicja RCE", "RCE source and definition")}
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
          {t("Maksimum", "Maximum")} <b>{numberLabel(max, 2)}</b>
        </span>
        <span className="price-selected">
          {numberLabel(chosen?.rcePlnMwh ?? null, 2)}{" "}
          <small>{chosen ? intervalLabel(chosen) : "—"}</small>
        </span>
      </div>
      <svg
        className="price-chart"
        ref={ref}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={t(
          "Rynkowa cena energii w zł/MWh. Wybierz kwadrans suwakiem.",
          "Market price in PLN/MWh. Use the slider to select a 15-minute interval.",
        )}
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
        label={t("Kwadrans na wykresie RCE", "15-minute interval on the RCE chart")}
        points={day.points}
        selected={selected}
        dispatch={dispatch}
      />
      <p className="chart-footnote">
        {min === null
          ? t("Brak cen RCE na ten dzień. ", "No RCE prices for this day. ")
          : chosen?.rcePlnMwh == null &&
            t("Brak RCE na ten kwadrans. ", "No RCE price for this interval. ")}
        {t(
          "PSE podaje RCE bez opłat i podatków. W taryfie dynamicznej sprzedawca może stosować inny indeks.",
          "PSE publishes the market price (RCE) before fees and taxes. Your supplier may use a different index for a dynamic tariff.",
        )}
      </p>
    </section>
  );
}
