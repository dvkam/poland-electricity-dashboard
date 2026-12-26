import { useTranslation } from "./language";
import { useLabels } from "./labels";
import { Disclosure } from "./Disclosure";
import { triggerPoint } from "./triggerMotion";
import type { Dispatch, ViewState } from "./commands";
import { ArrowDownLeft, ArrowUpRight, MoveUpRight } from "lucide-react";
import { flowDirection, intervalLabel, timeLabel, timeOffset } from "./data";
import "./flows.css";
import type { FlowDirection, Point } from "./data";
function flowFormats(locale: string) {
  return {
    standard: new Intl.NumberFormat(locale, {
      maximumFractionDigits: 6,
      signDisplay: "exceptZero",
    }),
    scientific: new Intl.NumberFormat(locale, {
      notation: "scientific",
      signDisplay: "exceptZero",
    }),
  };
}
const polishFlow = flowFormats("pl-PL");
const englishFlow = flowFormats("en-GB");
export function FlowMap({
  point,
  ui,
  dispatch,
}: {
  point: Point | undefined;
  ui: ViewState;
  dispatch: Dispatch;
}) {
  const t = useTranslation();
  const { flowMagnitude } = useLabels();
  const formats = t(polishFlow, englishFlow);
  function signedFlow(value: number | null) {
    if (value === null) return "—";
    return (
      value !== 0 && Math.abs(value) < 0.000001 ? formats.scientific : formats.standard
    ).format(value);
  }
  const netDirectionLabels: Record<FlowDirection, string> = {
    missing: t("Niepełne dane o przepływach", "Incomplete flow data"),
    import: t("import netto do Polski", "net imports into Poland"),
    export: t("eksport netto z Polski", "net exports from Poland"),
    balanced: t("wymiana zbilansowana", "balanced flow"),
  };
  const borderDirectionLabels: Record<FlowDirection, string> = {
    missing: t("Brak danych", "No data"),
    import: "Import",
    export: t("Eksport", "Export"),
    balanced: t("Równowaga", "Balanced"),
  };
  const countries = [
    { code: "SE", name: t("Szwecja", "Sweden"), x: 128, y: 45 },
    { code: "LT", name: t("Litwa", "Lithuania"), x: 355, y: 45 },
    { code: "DE", name: t("Niemcy", "Germany"), x: 75, y: 145 },
    { code: "UA", name: t("Ukraina", "Ukraine"), x: 403, y: 145 },
    { code: "CZ", name: t("Czechy", "Czechia"), x: 128, y: 247 },
    { code: "SK", name: t("Słowacja", "Slovakia"), x: 355, y: 247 },
  ] as const;
  const netDirection = flowDirection(point?.netImportMw);
  const net = flowMagnitude(point?.netImportMw, "GW");
  return (
    <section className="panel flow-panel" aria-labelledby="flow-heading">
      <div className="panel-heading">
        <h2 id="flow-heading">{t("Przepływy na granicach", "Cross-border flows")}</h2>
        <button
          className="icon-button"
          type="button"
          data-command="evidence.open"
          onClick={(event) =>
            dispatch(
              { type: "evidence.open", source: "flows" },
              { origin: triggerPoint(event), trigger: event.currentTarget },
            )
          }
          aria-label={t("Źródła przepływów", "Cross-border flow sources")}
        >
          <MoveUpRight size={19} />
        </button>
      </div>
      <div className="flow-summary">
        <strong>
          {net.value} <small>{net.unit}</small>
        </strong>
        <span>{netDirectionLabels[netDirection]}</span>
      </div>
      <svg
        className="flow-map"
        viewBox="0 0 480 295"
        role="img"
        aria-label={t(
          "Przepływy fizyczne między Polską a sześcioma krajami. Szczegóły w tabeli poniżej.",
          "Physical flows between Poland and six countries. See the table below for details.",
        )}
      >
        <defs>
          <pattern id="map-dots" width="14" height="14" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.8" fill="#dce2e8" />
          </pattern>
          <marker
            id="import-arrow"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10z" fill="var(--measurement-import)" />
          </marker>
          <marker
            id="export-arrow"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10z" fill="var(--measurement-export)" />
          </marker>
        </defs>
        <rect width="480" height="295" fill="url(#map-dots)" />
        {countries.map((country) => {
          const flow = point?.flows.find((item) => item.country === country.code);
          const value = flow?.signedImportMw ?? null;
          const importing = value !== null && value > 0;
          const empty = value === null || value === 0;
          const dx = country.x - 240;
          const dy = country.y - 146;
          const distance = Math.hypot(dx, dy);
          const inner = { x: 240 + (dx / distance) * 43, y: 146 + (dy / distance) * 43 };
          const outer = {
            x: country.x - (dx / distance) * 34,
            y: country.y - (dy / distance) * 34,
          };
          return (
            <g key={country.code}>
              <line
                x1={importing ? outer.x : inner.x}
                y1={importing ? outer.y : inner.y}
                x2={importing ? inner.x : outer.x}
                y2={importing ? inner.y : outer.y}
                stroke={
                  empty
                    ? "var(--measurement-empty)"
                    : importing
                      ? "var(--measurement-import)"
                      : "var(--measurement-export)"
                }
                strokeWidth={empty ? 1 : 2}
                strokeDasharray="4 5"
                markerEnd={
                  empty ? undefined : importing ? "url(#import-arrow)" : "url(#export-arrow)"
                }
              />
              <rect
                x={country.x - 37}
                y={country.y - 27}
                width="74"
                height="60"
                rx="9"
                fill="white"
                stroke="#e4e8ed"
              />
              <text x={country.x} y={country.y - 10} textAnchor="middle" className="country-name">
                {country.name}
              </text>
              <text x={country.x} y={country.y + 12} textAnchor="middle" className="country-value">
                {flowMagnitude(value, "MW").value}
              </text>
            </g>
          );
        })}
        <circle cx="240" cy="146" r="40" fill="#fff1f2" stroke="#f2c5ca" />
        <rect x="231" y="128" width="18" height="6" rx="1" fill="white" stroke="#eee" />
        <rect x="231" y="134" width="18" height="6" rx="1" fill="#df3545" />
        <text x="240" y="161" textAnchor="middle" className="poland-name">
          {t("Polska", "Poland")}
        </text>
      </svg>
      <div className="flow-legend">
        <span>
          <ArrowDownLeft size={15} color="var(--measurement-import-icon)" /> Import
        </span>
        <span>
          <ArrowUpRight size={15} color="var(--measurement-export)" /> {t("Eksport", "Export")}
        </span>
        <span>MW · {point ? `${timeLabel(point.start)} (${timeOffset(point.start)})` : "—"}</span>
      </div>
      <Disclosure
        id="borders"
        variant="border-readings"
        label={t("Tabela przepływów na granicach", "Cross-border flow table")}
        ui={ui}
        dispatch={dispatch}
      >
        <table>
          <caption>
            {t("Saldo dla Polski", "Net flow into Poland")}
            {point ? " · " + intervalLabel(point) : ""}
          </caption>
          <thead>
            <tr>
              <th scope="col">{t("Kraj", "Country")}</th>
              <th scope="col">{t("Saldo (MW)", "Net flow (MW)")}</th>
              <th scope="col">{t("Kierunek netto", "Net direction")}</th>
            </tr>
          </thead>
          <tbody>
            {countries.map(({ code, name }) => {
              const value =
                point?.flows.find((flow) => flow.country === code)?.signedImportMw ?? null;
              const direction = borderDirectionLabels[flowDirection(value)];
              return (
                <tr key={code}>
                  <th scope="row">{name}</th>
                  <td>{signedFlow(value)}</td>
                  <td>{direction}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Disclosure>
      <p className="chart-footnote">
        {t(
          "Strzałki pokazują kierunek fizycznego przepływu netto. Kreska oznacza brak odczytu.",
          "Arrows show the net direction of physical flows. A dash means the reading is missing.",
        )}
      </p>
    </section>
  );
}
