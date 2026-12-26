import { useTranslation } from "./language";
import { useLabels } from "./labels";
import { Disclosure } from "./Disclosure";
import { memo } from "react";
import type { Dispatch, ViewState } from "./commands";
import { ArrowUpRight, Leaf, Sun, Zap } from "lucide-react";
import { intervalLabel, isPseGeneration, mwToGw } from "./data";
import type { Day } from "./data";
import { coveredTime } from "./daySummary";
import type { DaySummary, Reading } from "./daySummary";
import "./coverage.css";

type IntervalDisclosureId = "solar" | "renewables" | "prices";

function IntervalLinks({
  items,
  title,
  id,
  focus,
  ui,
  dispatch,
}: {
  items: Reading[];
  title: string;
  id: IntervalDisclosureId;
  focus: "timeline" | "price";
  ui: ViewState;
  dispatch: Dispatch;
}) {
  function link(item: Reading) {
    return (
      <button
        className="text-link"
        type="button"
        data-command="interval.select"
        onClick={() => dispatch({ type: "interval.select", index: item.index, focus })}
      >
        {intervalLabel(item)} <ArrowUpRight size={14} aria-hidden />
      </button>
    );
  }
  const [first] = items;
  if (!first) return null;
  if (items.length === 1) return link(first);
  return (
    <Disclosure
      id={id}
      variant="summary-intervals"
      label={`${title} (${items.length})`}
      ui={ui}
      dispatch={dispatch}
    >
      <ul>
        {items.map((item) => (
          <li key={item.start}>{link(item)}</li>
        ))}
      </ul>
    </Disclosure>
  );
}

export const DailySummary = memo(function DailySummary({
  day,
  summary,
  ui,
  dispatch,
}: {
  day: Day;
  summary: DaySummary;
  ui: ViewState;
  dispatch: Dispatch;
}) {
  const t = useTranslation();
  const { numberLabel } = useLabels();
  const pse = day.sources.some(isPseGeneration);
  const time = (count: number) => coveredTime(count, day.points.length, t);
  return (
    <section className="stories-section" aria-labelledby="stories-heading">
      <div className="section-title">
        <h2 id="stories-heading" tabIndex={-1}>
          {t("Podsumowanie dnia", "Daily summary")}
        </h2>
      </div>
      <div className="stories-grid">
        <article className="story">
          <span className="story-icon solar">
            <Sun size={20} />
          </span>
          <span className="story-kicker">
            {pse
              ? t("Najwyższy odczyt fotowoltaiki", "Highest solar reading")
              : t("Najwyższa średnia moc fotowoltaiki", "Highest average solar output")}
          </span>
          <h3>
            {summary.peak === null
              ? t("Brak pomiarów", "No readings")
              : numberLabel(mwToGw(summary.peak), 2) + " GW"}
          </h3>
          {summary.peak !== null && (
            <p>
              {t("Zakończone pomiary obejmują", "Completed readings cover")}{" "}
              {time(summary.solarCount)}
            </p>
          )}
          <IntervalLinks
            items={summary.peaks}
            title={t("Przedziały z maksimum", "Peak intervals")}
            id="solar"
            focus="timeline"
            ui={ui}
            dispatch={dispatch}
          />
        </article>
        <article className="story">
          <span className="story-icon green">
            <Leaf size={20} />
          </span>
          <span className="story-kicker">
            {pse
              ? t("Najwyższa łączna moc wiatru i słońca", "Peak wind and solar output combined")
              : t("Udział OZE w produkcji", "Renewable share of generation")}
          </span>
          <h3>
            {pse
              ? summary.combinedPeak === null
                ? t("Brak pomiarów", "No readings")
                : numberLabel(mwToGw(summary.combinedPeak), 2) + " GW"
              : summary.share === null
                ? t("Brak danych do obliczeń", "Insufficient data")
                : numberLabel(summary.share, 1) + "%"}
          </h3>
          {pse && summary.combinedPeak !== null && (
            <p>
              {t("Zakończone pomiary obejmują", "Completed readings cover")}{" "}
              {time(summary.combinedCount)}
            </p>
          )}
          {summary.share !== null && (
            <p>
              {t(
                "Szacunek bez energii z magazynów. Dane obejmują",
                "This estimate excludes storage discharge. Readings cover",
              )}{" "}
              {time(summary.renewableCount)}
            </p>
          )}
          <IntervalLinks
            items={summary.contributors}
            title={
              pse
                ? t("Przedziały z maksimum", "Peak intervals")
                : t("Uwzględnione pomiary", "Readings used")
            }
            id="renewables"
            focus="timeline"
            ui={ui}
            dispatch={dispatch}
          />
        </article>
        <article className="story">
          <span className="story-icon rose">
            <Zap size={20} />
          </span>
          <span className="story-kicker">{t("Najniższa RCE", "Lowest market price")}</span>
          <h3>
            {summary.minimum === null
              ? t("Brak cen", "No prices")
              : numberLabel(summary.minimum, 2) + t(" zł/MWh", " PLN/MWh")}
          </h3>
          {summary.minimum !== null && (
            <p>
              {t("Opublikowane ceny obejmują", "Published prices cover")} {time(summary.priceCount)}
            </p>
          )}
          <IntervalLinks
            items={summary.minima}
            title={t("Przedziały z minimum", "Lowest price intervals")}
            id="prices"
            focus="price"
            ui={ui}
            dispatch={dispatch}
          />
        </article>
      </div>
      <Disclosure
        id="coverage"
        variant="summary-coverage"
        label={t("Dostępność danych", "Data coverage")}
        ui={ui}
        dispatch={dispatch}
      >
        <div className="coverage-grid">
          {summary.feeds.map((feed) => (
            <section className="coverage-feed" key={feed.name}>
              <h3>{feed.name}</h3>
              <strong>{time(feed.count)}</strong>
              {feed.latest && (
                <p>
                  {t("Ostatni odczyt", "Latest reading")} · {intervalLabel(feed.latest)}
                </p>
              )}
              {feed.gaps.length > 0 && (
                <>
                  <p>{t("Brak danych", "Missing data")}</p>
                  <ul>
                    {feed.gaps.map((gap) => (
                      <li key={gap.start}>{intervalLabel(gap)}</li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          ))}
        </div>
      </Disclosure>
    </section>
  );
});
