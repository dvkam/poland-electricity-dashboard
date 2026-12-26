import {
  borderCodes,
  fuels,
  generationIntervalMinutes,
  guidanceHourInterval,
  isPseGeneration,
  sourceIds,
} from "./data";
import type { Day } from "./data";

type Cell = string | number | boolean | null | undefined;

function csvCell(value: Cell): string {
  if (value == null) return "";
  if (typeof value !== "string") return String(value);
  return /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
}

export function dayCsv(day: Day): string {
  const pse = day.sources.find(isPseGeneration);
  const header = [
    "start_utc",
    "end_utc",
    "generation_start_utc",
    "generation_end_utc",
    "generation_mw",
    "demand_mw",
    "renewable_percent",
    "net_physical_import_mw",
    "rce_pln_mwh",
    "generation_interval_minutes",
    ...fuels.map(({ key }) => `generation_${key}_mw`),
    "pumping_mw",
    "price_published_at_utc",
    "guidance_code",
    "guidance_start_utc",
    "guidance_end_utc",
    "guidance_published_at_utc",
    ...borderCodes.flatMap((code) => [
      `${code}_net_import_mw`,
      `${code}_import_mw`,
      `${code}_export_mw`,
      `${code}_import_published_at_utc`,
      `${code}_export_published_at_utc`,
    ]),
    "generation_provider_generated_at_utc",
    ...sourceIds.flatMap((id) => [
      `${id}_endpoint`,
      `${id}_fetched_at_utc`,
      `${id}_cached`,
      `${id}_revalidating`,
      `${id}_error`,
    ]),
    ...(pse
      ? [
          "generation_method",
          "fuel_revalidating",
          "fuel_error",
          "demand_endpoint",
          "demand_fetched_at_utc",
          "demand_cached",
          "demand_revalidating",
          "demand_error",
        ]
      : []),
  ];
  const resources = new Map(day.sources.map((source) => [source.id, source]));
  const provenance = [
    resources.get("generation")?.providerGeneratedAt,
    ...sourceIds.flatMap((id) => {
      const source = resources.get(id);
      return [
        source?.endpoint,
        source?.fetchedAt,
        source?.cached,
        source?.revalidating,
        source?.error,
      ];
    }),
    ...(pse
      ? [
          "PSE provisional fuel sum. Other includes waste where reported. Storage covers pumped hydro only. No separate battery category.",
          pse.fuelRevalidating,
          pse.fuelError,
          pse.demandEndpoint,
          pse.demandFetchedAt,
          pse.demandCached,
          pse.demandRevalidating,
          pse.demandError,
        ]
      : []),
  ];
  const rows = day.points.map((p) => {
    const generationMinutes = generationIntervalMinutes(p);
    const guidance =
      p.guidance !== null || p.guidancePublishedAt !== null ? guidanceHourInterval(p) : null;
    const flows = new Map(p.flows.map((flow) => [flow.country, flow]));
    return [
      p.start,
      p.end,
      p.generationStart,
      p.generationEnd,
      p.generationMw,
      p.demandMw,
      p.renewablePercent,
      p.netImportMw,
      p.rcePlnMwh,
      generationMinutes,
      ...fuels.map(({ key }) => p.generation[key]),
      p.pumpingMw,
      p.pricePublishedAt,
      p.guidance,
      guidance?.start ?? null,
      guidance?.end ?? null,
      p.guidancePublishedAt,
      ...borderCodes.flatMap((code) => {
        const flow = flows.get(code);
        return [
          flow?.signedImportMw,
          flow?.importMw,
          flow?.exportMw,
          flow?.importPublishedAt,
          flow?.exportPublishedAt,
        ];
      }),
      ...provenance,
    ]
      .map(csvCell)
      .join(",");
  });
  return [header.join(","), ...rows].join("\r\n") + "\r\n";
}

export function downloadCsv(day: Day) {
  const blob = new Blob([dayCsv(day)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "prad-polski-" + day.date + ".csv";
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
