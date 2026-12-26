import { z } from "zod/mini";

const nullableNumber = z.nullable(z.number());
const timestamp = z.iso.datetime({ offset: true });
export const fuels = [
  { key: "coal", label: "Węgiel kamienny", short: "Węgiel", color: "#465264" },
  { key: "lignite", label: "Węgiel brunatny", short: "Brunatny", color: "#8a98a8" },
  { key: "gas", label: "Gaz", short: "Gaz", color: "#b3bac6" },
  { key: "wind", label: "Wiatr", short: "Wiatr", color: "#3f9b8f" },
  { key: "solar", label: "Słońce", short: "Słońce", color: "#efbb48" },
  { key: "hydro", label: "Woda", short: "Woda", color: "#559aca" },
  { key: "biomass", label: "Biomasa", short: "Biomasa", color: "#8baf6d" },
  { key: "storage", label: "Magazyny energii", short: "Magazyny", color: "#9c87bc" },
  { key: "other", label: "Pozostałe", short: "Inne", color: "#c4cbd3" },
] as const;
export type Fuel = (typeof fuels)[number]["key"];
export const borderCodes = ["DE", "CZ", "SK", "UA", "LT", "SE"] as const;
export const sourceIds = ["generation", "flows", "prices", "guidance"] as const;
export const sourceSchema = z.object({
  id: z.enum(sourceIds),
  name: z.string(),
  url: z.url(),
  endpoint: z.url(),
  note: z.string(),
  fetchedAt: z.nullable(timestamp),
  providerGeneratedAt: z.optional(z.nullable(timestamp)),
  cached: z.boolean(),
  revalidating: z.optional(z.boolean()),
  error: z.nullable(z.string()),
});
export const pointSchema = z.object({
  start: timestamp,
  end: timestamp,
  generationStart: z.nullable(timestamp),
  generationEnd: z.nullable(timestamp),
  generation: z.object({
    coal: nullableNumber,
    lignite: nullableNumber,
    gas: nullableNumber,
    wind: nullableNumber,
    solar: nullableNumber,
    hydro: nullableNumber,
    biomass: nullableNumber,
    storage: nullableNumber,
    other: nullableNumber,
  }),
  generationMw: nullableNumber,
  demandMw: nullableNumber,
  renewablePercent: nullableNumber,
  pumpingMw: nullableNumber,
  netImportMw: nullableNumber,
  flows: z.array(
    z.object({
      country: z.enum(borderCodes),
      from: z.string(),
      to: z.string(),
      mw: nullableNumber,
      signedImportMw: nullableNumber,
      importMw: z.optional(nullableNumber),
      exportMw: z.optional(nullableNumber),
      importPublishedAt: z.optional(z.nullable(timestamp)),
      exportPublishedAt: z.optional(z.nullable(timestamp)),
      kind: z.literal("physical"),
      publishedAt: z.nullable(timestamp),
    }),
  ),
  rcePlnMwh: nullableNumber,
  pricePublishedAt: z.nullable(timestamp),
  guidance: z.nullable(z.int().check(z.gte(0), z.lte(3))),
  guidancePublishedAt: z.nullable(timestamp),
});
const quarterMs = 15 * 60_000;
export const daySchema = z
  .object({
    schemaVersion: z.literal(1),
    date: z.string(),
    timezone: z.literal("Europe/Warsaw"),
    generatedAt: timestamp,
    sources: z.array(sourceSchema),
    points: z.array(pointSchema).check(z.minLength(92), z.maxLength(100)),
  })
  .check(
    z.refine(({ sources }) => new Set(sources.map(({ id }) => id)).size === sources.length, {
      path: ["sources"],
      message: "Source IDs must be unique",
    }),
    z.refine(
      ({ points }) =>
        points.every(
          ({ flows }) => new Set(flows.map((flow) => flow.country)).size === flows.length,
        ),
      { path: ["points"], message: "Each quarter can have only one net flow per border" },
    ),
    z.refine(
      ({ date, points }) => {
        const first = points[0];
        if (!first) return false;
        const start = Date.parse(first.start);
        const end = start + points.length * quarterMs;
        return (
          start % quarterMs === 0 &&
          today(start) === date &&
          today(start - 1) !== date &&
          today(end - 1) === date &&
          today(end) !== date &&
          points.every(
            (point, index) =>
              !/\.[0-9]*[1-9]/.test(point.start) &&
              !/\.[0-9]*[1-9]/.test(point.end) &&
              Date.parse(point.start) === start + index * quarterMs &&
              Date.parse(point.end) === start + (index + 1) * quarterMs,
          )
        );
      },
      { path: ["points"], message: "Quarters must cover the Warsaw day in chronological order" },
    ),
  );
export type Day = z.infer<typeof daySchema>;
export type Point = z.infer<typeof pointSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type SourceId = Source["id"];

const timeFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  hour: "2-digit",
  minute: "2-digit",
});
const fullTimeFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  dateStyle: "medium",
  timeStyle: "long",
});
export const fullTime = (iso: string) => fullTimeFormatter.format(new Date(iso));
const offsetFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Warsaw",
  timeZoneName: "shortOffset",
});
const boundaries = new Map<string, { time: string; offset: string }>();
function boundaryLabel(iso: string) {
  const cached = boundaries.get(iso);
  if (cached) return cached;
  const date = new Date(iso);
  const label = {
    time: timeFormatter.format(date),
    offset:
      offsetFormatter
        .formatToParts(date)
        .find((part) => part.type === "timeZoneName")
        ?.value.replace("GMT", "UTC") ?? "Europe/Warsaw",
  };
  if (boundaries.size >= 1024) {
    for (const oldest of boundaries.keys()) {
      boundaries.delete(oldest);
      break;
    }
  }
  boundaries.set(iso, label);
  return label;
}
export const timeLabel = (iso: string) => boundaryLabel(iso).time;
export const timeOffset = (iso: string) => boundaryLabel(iso).offset;
export function intervalLabel(point: Pick<Point, "start" | "end">): string {
  const start = boundaryLabel(point.start);
  const end = boundaryLabel(point.end);
  return start.offset === end.offset
    ? `${start.time}–${end.time} (${start.offset})`
    : `${start.time} ${start.offset}–${end.time} ${end.offset}`;
}
export function generationIntervalMinutes(point: Point): number | null {
  if (!point.generationStart || !point.generationEnd) return null;
  return (Date.parse(point.generationEnd) - Date.parse(point.generationStart)) / 60_000;
}
export function generationIntervalLabel(point: Point): string {
  const minutes = generationIntervalMinutes(point);
  if (minutes === null || !point.generationStart || !point.generationEnd) return "Brak pomiaru";
  return `${minutes === 60 ? "Średnia godzinowa" : "Średnia 15-minutowa"} · ${intervalLabel({ start: point.generationStart, end: point.generationEnd })}`;
}
export function guidanceHourInterval(point: Pick<Point, "start">): { start: string; end: string } {
  const hour = Math.floor(Date.parse(point.start) / 3_600_000) * 3_600_000;
  return {
    start: new Date(hour).toISOString(),
    end: new Date(hour + 3_600_000).toISOString(),
  };
}
export function mwToGw(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : value / 1000;
}
export function fuelSharePercent(
  fuelMw: number | null,
  totalMw: number | null | undefined,
): number | null {
  return fuelMw !== null && totalMw ? (fuelMw / totalMw) * 100 : null;
}
export type FlowDirection = "missing" | "import" | "export" | "balanced";
export function flowDirection(signedImportMw: number | null | undefined): FlowDirection {
  if (signedImportMw === null || signedImportMw === undefined) return "missing";
  if (signedImportMw > 0) return "import";
  if (signedImportMw < 0) return "export";
  return "balanced";
}
const smallFlowMw = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 3 });
export function flowMagnitude(signedMw: number | null | undefined, unit: "MW" | "GW") {
  const mw = signedMw == null ? null : Math.abs(signedMw);
  // Keep a directional flow distinct from a genuinely balanced reading.
  if (mw !== null && mw > 0 && mw < (unit === "GW" ? 5 : 0.5)) {
    return { value: mw < 0.001 ? "<0,001" : smallFlowMw.format(mw), unit: "MW" };
  }
  return {
    value: unit === "GW" ? numberLabel(mwToGw(mw), 2) : numberLabel(mw, 0),
    unit,
  };
}
export function priceBounds(points: readonly Point[]) {
  const valid = points.flatMap((point) => (point.rcePlnMwh === null ? [] : [point.rcePlnMwh]));
  const min = valid.length ? Math.min(...valid) : null;
  const max = valid.length ? Math.max(...valid) : null;
  return {
    min,
    max,
    low: Math.min(0, min ?? 0),
    high: Math.max(100, max ?? 100),
  };
}
export function timelineCeilingMw(points: readonly Point[]): number {
  const maxValue = Math.max(
    10_000,
    ...points.map((point) => Math.max(point.generationMw ?? 0, point.demandMw ?? 0)),
  );
  return Math.ceil(maxValue / 5000) * 5000;
}
export type SourceDeliveryStatus =
  | { kind: "revalidating"; label: "Ostatni zapis · aktualizacja w toku" }
  | { kind: "missing"; label: "Brak danych ze źródła" }
  | { kind: "stale-cache"; label: "Ostatni dostępny zapis" }
  | { kind: "cached"; label: "Zapis w pamięci podręcznej" }
  | { kind: "live"; label: "Odpowiedź źródła" };
export function sourceDeliveryStatus(source: Source): SourceDeliveryStatus {
  if (source.revalidating) {
    return { kind: "revalidating", label: "Ostatni zapis · aktualizacja w toku" };
  }
  if (source.fetchedAt === null) {
    return { kind: "missing", label: "Brak danych ze źródła" };
  }
  if (source.cached) {
    return source.error
      ? { kind: "stale-cache", label: "Ostatni dostępny zapis" }
      : { kind: "cached", label: "Zapis w pamięci podręcznej" };
  }
  return { kind: "live", label: "Odpowiedź źródła" };
}
const numberFormats = new Map<number, Intl.NumberFormat>();
export function numberLabel(value: number | null, digits = 1) {
  if (value === null) return "—";
  let formatter = numberFormats.get(digits);
  if (!formatter) {
    formatter = new Intl.NumberFormat("pl-PL", {
      maximumFractionDigits: digits,
      minimumFractionDigits: digits,
    });
    numberFormats.set(digits, formatter);
  }
  return formatter.format(value);
}
const warsawDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const today = (now = Date.now()) => warsawDate.format(new Date(now));
export function shiftDate(date: string, days: number): string {
  const result = new Date(date + "T12:00:00Z");
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}
const longDate = new Intl.DateTimeFormat("pl-PL", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Europe/Warsaw",
});
export const dateLabel = (date: string) => longDate.format(new Date(date + "T12:00:00Z"));

export function completedGeneration(point: Point, now: number): boolean {
  const hasReading =
    point.generationMw !== null ||
    point.demandMw !== null ||
    point.renewablePercent !== null ||
    Object.values(point.generation).some((value) => value !== null);
  return hasReading && Date.parse(point.generationEnd ?? point.end) <= now;
}

export function latestIndex(points: readonly Point[], now = Date.now()): number | null {
  let index: number | null = null;
  points.forEach((point, i) => {
    if (completedGeneration(point, now)) index = i;
  });
  return index;
}

export function fallbackInterval(points: readonly Point[], now: number) {
  const hasFlow = (point: Point) =>
    point.netImportMw !== null ||
    point.flows.some(
      (flow) =>
        flow.mw !== null ||
        flow.signedImportMw !== null ||
        flow.importMw != null ||
        flow.exportMw != null,
    );
  const completed = points.findLastIndex(
    (point) => Date.parse(point.end) <= now && (point.rcePlnMwh !== null || hasFlow(point)),
  );
  if (completed >= 0) {
    return { index: completed, label: "Ostatni dostępny przedział PSE" };
  }
  const published = points.findIndex(
    (point) => Date.parse(point.end) > now && (point.rcePlnMwh !== null || point.guidance !== null),
  );
  const index =
    published >= 0 ? published : points.findLastIndex((point) => point.guidance !== null);
  if (index < 0) return null;
  return {
    index,
    label:
      points[index]?.rcePlnMwh != null ? "Opublikowana cena RCE" : "Wskazanie Kompasu · nie pomiar",
  };
}

export type ObservationStatus =
  | { kind: "missing"; label: "Brak pomiaru" }
  | { kind: "historical"; label: "Dane historyczne" }
  | { kind: "delayed"; label: "Dane opóźnione" }
  | { kind: "current"; label: "Ostatni pomiar" };

export function observationStatus(
  point: Point | undefined,
  date: string,
  now = Date.now(),
): ObservationStatus {
  if (!point || !completedGeneration(point, now)) {
    return { kind: "missing", label: "Brak pomiaru" };
  }
  if (date !== today(now)) return { kind: "historical", label: "Dane historyczne" };
  const age = now - Date.parse(point.generationEnd ?? point.end);
  if (age > 3_600_000) return { kind: "delayed", label: "Dane opóźnione" };
  return { kind: "current", label: "Ostatni pomiar" };
}

export function observationState(point: Point | undefined, date: string, now = Date.now()): string {
  return observationStatus(point, date, now).label;
}

export function renewableEnergyWeight(point: Point): number {
  const storage = point.generation.storage;
  if (point.generationMw === null || point.renewablePercent === null || storage === null) return 0;
  const hours = (Date.parse(point.end) - Date.parse(point.start)) / 3_600_000;
  return Math.max(0, point.generationMw - storage) * hours;
}

export function renewableEnergyShare(points: readonly Point[]): number | null {
  let renewable = 0;
  let total = 0;
  for (const point of points) {
    const energy = renewableEnergyWeight(point);
    if (point.renewablePercent === null || energy <= 0) continue;
    total += energy;
    renewable += (energy * point.renewablePercent) / 100;
  }
  return total > 0 ? (renewable / total) * 100 : null;
}

export const tariffCopy = {
  G11: {
    title: "Nawet gdy cena na giełdzie spada, Twoja stawka nie zmienia się z godziny na godzinę.",
    text: "Przy stałej, jednostrefowej cenie energii przesunięcie tego samego zużycia na inną porę zwykle nie obniża kosztu. RCE nie jest ceną Twojej umowy.",
    note: "Najpierw sprawdź cenę energii i opłaty na swojej fakturze.",
  },
  G12: {
    title: "Liczą się strefy Twojej taryfy.",
    text: "W taryfie strefowej koszt zależy od godzin i warunków określonych w umowie oraz taryfie dystrybucyjnej. Dzisiejszy wykres RCE nie wyznacza tych stref.",
    note: "Godziny i stawki mogą różnić się między operatorami i ofertami.",
  },
  dynamic: {
    title: "Sprawdź, jaki indeks rozlicza Twoja umowa.",
    text: "Cena dynamiczna może zależeć od innego indeksu niż RCE. Do ceny energii dochodzą składniki umowy, dystrybucja i podatki. Ujemne RCE nie oznacza automatycznie darmowego prądu.",
    note: "Nie obliczamy tutaj rachunku ani oszczędności.",
  },
  PV: {
    title: "Własny prąd ma własną ekonomię.",
    text: "Autokonsumpcja może mieć wartość także przy stałej cenie zakupu. Wynik zależy od Twojej produkcji, zużycia i sposobu rozliczania nadwyżek: opustów, RCEm lub RCE.",
    note: "Krajowa produkcja PV nie jest prognozą Twojej instalacji.",
  },
} as const;
export type Tariff = keyof typeof tariffCopy;
