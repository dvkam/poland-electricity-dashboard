import type { Source } from "./data";
import { isPseGeneration } from "./data";

export function sourceName(source: Source) {
  if (isPseGeneration(source)) return "PSE · generation by fuel and demand";
  return {
    generation: "Energy-Charts · Fraunhofer ISE",
    flows: "PSE · physical flows",
    prices: "PSE · electricity market price (RCE)",
    guidance: "PSE · Energy Compass",
  }[source.id];
}

export function sourceNote(source: Source) {
  switch (source.id) {
    case "generation": {
      if (isPseGeneration(source))
        return "We sum the fuel categories in PSE’s his-gen-pal-sire report. Other includes waste when reported. Storage covers pumped hydro output only. Demand comes from a separate report (his-wlk-cal) and may arrive later.";
      const chart = source.endpoint.startsWith("https://www.energy-charts.info/charts/power/");
      return (
        (chart
          ? "From the monthly Energy-Charts graph for Poland. The API was unavailable at retrieval. "
          : "") +
        "Public net generation and demand from ENTSO-E. The national mix differs from the electricity used in any one home. Storage is shown separately from renewables."
      );
    }
    case "flows":
      return "PSE reports physical flows on six borders at the end of each quarter-hour. For each border we subtract exports from imports. The arrow shows the net direction.";
    case "prices":
      return "RCE is a market price in PLN/MWh. It excludes charges and taxes. Dynamic contracts can use a different index.";
    case "guidance":
      return "PSE’s forecast recommends when to use electricity. We show the active forecast for each hour.";
  }
}

export function sourceError(source: Source) {
  const error = source.error;
  if (!error) return null;
  const status = error.match(/HTTP \d{3}/)?.[0];
  if (status) return `The source returned ${status}.`;
  if (error.includes("starszą wersję")) return "PSE returned an older revision of this report.";
  if (error.includes("wszystkich zapisanych"))
    return "The API returned fewer readings than the saved copy.";
  if (error.includes("zapisać lokalnej kopii"))
    return "Received fresh data but could not save a local copy.";
  if (error.includes("Upłynął czas")) return "The request timed out.";
  if (error.includes("limit czasu")) return "Connection failed or timed out.";
  if (error.includes("limit rozmiaru")) return "The response exceeded the size limit.";
  if (error.includes("przetworzyć")) return "Could not read the source response.";
  return "Could not retrieve valid data from this source.";
}
