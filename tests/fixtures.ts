import type { Day, Point } from "../src/data";

// Deterministic browser-test data only. Production never imports this module.
export function fixtureDay(date = "2026-10-25"): Day {
  const spring = date === "2026-03-29";
  const autumn = date === "2026-10-25";
  const length = spring ? 92 : autumn ? 100 : 96;
  const start = Date.parse(date + (spring ? "T00:00:00+01:00" : "T00:00:00+02:00"));
  const points = Array.from({ length }, (_, index): Point => ({
    start: new Date(start + index * 900_000).toISOString(),
    end: new Date(start + (index + 1) * 900_000).toISOString(),
    generationStart: new Date(start + index * 900_000).toISOString(),
    generationEnd: new Date(start + (index + 1) * 900_000).toISOString(),
    generation: {
      coal: 8000,
      lignite: 4000,
      gas: 2000,
      wind: 3000,
      solar: 1000,
      hydro: 200,
      biomass: 400,
      storage: 300,
      other: 100,
    },
    generationMw: 19000,
    demandMw: 20000,
    renewablePercent: 25,
    pumpingMw: 100,
    netImportMw: 1000,
    flows: [],
    rcePlnMwh: index === 10 ? -42 : 200 + index,
    pricePublishedAt: null,
    guidance: 1,
    guidancePublishedAt: null,
  }));
  return {
    schemaVersion: 1,
    date,
    timezone: "Europe/Warsaw",
    generatedAt: "2026-10-25T12:00:00Z",
    points,
    sources: [
      {
        id: "generation",
        name: "Test source",
        url: "https://example.com/",
        endpoint: "https://example.com/data",
        note: "Browser fixture",
        fetchedAt: "2026-10-25T12:00:00Z",
        cached: false,
        error: null,
      },
    ],
  };
}

export function fixturePseDay(): Day {
  const day = fixtureDay();
  const endpoint =
    "https://api.raporty.pse.pl/api/his-gen-pal-sire?$filter=business_date%20eq%20%272026-10-25%27";
  day.sources[0] = {
    ...day.sources[0]!,
    name: "PSE · produkcja według paliw",
    note: "Wstępna suma według paliw.",
    url: "https://api.raporty.pse.pl/",
    endpoint,
    fuelError: null,
    fuelRevalidating: false,
    demandEndpoint: endpoint.replace("his-gen-pal-sire", "his-wlk-cal"),
    demandFetchedAt: "2026-10-25T11:57:00Z",
    demandCached: true,
    demandRevalidating: false,
    demandError: null,
  };
  for (const [i, point] of day.points.entries()) {
    point.pumpingMw = point.renewablePercent = null;
    if (i >= 55) point.demandMw = null;
    if (i > 55) {
      point.generationMw = point.generationStart = point.generationEnd = null;
      for (const key of Object.keys(point.generation) as (keyof typeof point.generation)[]) {
        point.generation[key] = null;
      }
    }
  }
  return day;
}
