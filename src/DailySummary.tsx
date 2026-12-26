import { Disclosure } from "./Disclosure";
import { memo } from "react";
import type { Dispatch, ViewState } from "./commands";
import { ArrowUpRight, Leaf, Sun, Zap } from "lucide-react";
import { intervalLabel, mwToGw, numberLabel } from "./data";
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
  const time = (count: number) => coveredTime(count, day.points.length);
  return (
    <section className="stories-section" aria-labelledby="stories-heading">
      <div className="section-title">
        <h2 id="stories-heading" tabIndex={-1}>
          Podsumowanie dnia
        </h2>
      </div>
      <div className="stories-grid">
        <article className="story">
          <span className="story-icon solar">
            <Sun size={20} />
          </span>
          <span className="story-kicker">Najwyższa średnia moc fotowoltaiki</span>
          <h3>
            {summary.peak === null ? "Brak pomiarów" : numberLabel(mwToGw(summary.peak), 2) + " GW"}
          </h3>
          {summary.peak !== null && <p>Zakończone pomiary obejmują {time(summary.solarCount)}</p>}
          <IntervalLinks
            items={summary.peaks}
            title="Przedziały z maksimum"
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
          <span className="story-kicker">Udział OZE w produkcji</span>
          <h3>
            {summary.share === null
              ? "Brak danych do obliczeń"
              : numberLabel(summary.share, 1) + "%"}
          </h3>
          {summary.share !== null && (
            <p>Szacunek bez energii z magazynów. Dane obejmują {time(summary.renewableCount)}</p>
          )}
          <IntervalLinks
            items={summary.contributors}
            title="Uwzględnione pomiary"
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
          <span className="story-kicker">Najniższa RCE</span>
          <h3>
            {summary.minimum === null ? "Brak cen" : numberLabel(summary.minimum, 2) + " zł/MWh"}
          </h3>
          {summary.minimum !== null && <p>Opublikowane ceny obejmują {time(summary.priceCount)}</p>}
          <IntervalLinks
            items={summary.minima}
            title="Przedziały z minimum"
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
        label="Dostępność danych"
        ui={ui}
        dispatch={dispatch}
      >
        <div className="coverage-grid">
          {summary.feeds.map((feed) => (
            <section className="coverage-feed" key={feed.name}>
              <h3>{feed.name}</h3>
              <strong>{time(feed.count)}</strong>
              {feed.latest && <p>Ostatni odczyt · {intervalLabel(feed.latest)}</p>}
              {feed.gaps.length > 0 && (
                <>
                  <p>Brak danych</p>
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
