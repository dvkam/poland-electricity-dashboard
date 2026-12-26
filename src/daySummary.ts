import { t as translate } from "./language";
import {
  completedGeneration,
  guidanceHourInterval,
  renewableEnergyShare,
  renewableEnergyWeight,
} from "./data";
import type { Point } from "./data";

export type Interval = Pick<Point, "start" | "end">;
export type Reading = Interval & { index: number };

const polishHours = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 });
const englishHours = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });

export function coveredTime(quarters: number, dayQuarters: number, t = translate): string {
  return t(
    `${polishHours.format(quarters / 4)} z ${dayQuarters / 4} godz.`,
    `${englishHours.format(quarters / 4)} of ${dayQuarters / 4} hours`,
  );
}

function generationInterval(point: Point): Interval {
  return { start: point.generationStart ?? point.start, end: point.generationEnd ?? point.end };
}

function readings(
  points: readonly Point[],
  included: (point: Point) => boolean,
  generation: boolean,
): Reading[] {
  const intervals: Reading[] = [];
  points.forEach((point, index) => {
    if (!included(point)) return;
    const { start, end } = generation ? generationInterval(point) : point;
    if (intervals.at(-1)?.start !== start) intervals.push({ index, start, end });
  });
  return intervals;
}

function coverage(
  points: readonly Point[],
  present: (point: Point) => boolean,
  sourceInterval: (point: Point) => Interval = (point) => point,
) {
  const gaps: Interval[] = [];
  let latest: Point | undefined;
  let count = 0;
  for (const point of points) {
    if (present(point)) {
      latest = point;
      count++;
    } else {
      const gap = gaps.at(-1);
      if (gap?.end === point.start) gap.end = point.end;
      else gaps.push({ start: point.start, end: point.end });
    }
  }
  return { count, latest: latest && sourceInterval(latest), gaps };
}

export function windAndSolar(point?: Point) {
  const { wind, solar } = point?.generation ?? {};
  return wind == null || solar == null ? null : wind + solar;
}

export function summarize(
  points: readonly Point[],
  now: number,
  t = translate,
  pseGeneration = false,
) {
  const complete = (p: Point) => completedGeneration(p, now);
  const solar = (p: Point) => complete(p) && p.generation.solar !== null;
  const eligible = (p: Point) => complete(p) && renewableEnergyWeight(p) > 0;
  const price = (p: Point) => p.rcePlnMwh !== null;
  const solarValues = points.filter(solar).map((p) => p.generation.solar!);
  const prices = points.filter(price).map((p) => p.rcePlnMwh!);
  const peak = solarValues.length ? Math.max(...solarValues) : null;
  const minimum = prices.length ? Math.min(...prices) : null;
  const renewable = pseGeneration ? [] : points.filter(eligible);
  const combined = pseGeneration
    ? points
        .filter(complete)
        .map(windAndSolar)
        .filter((v) => v !== null)
    : [];
  const combinedPeak = combined.length ? Math.max(...combined) : null;
  const generation = {
    name: pseGeneration
      ? t("Suma według paliw", "Fuel sum")
      : t("Łączna produkcja", "Total generation"),
    ...coverage(points, (p) => complete(p) && p.generationMw !== null, generationInterval),
  };
  const demand = pseGeneration
    ? {
        name: t("Zapotrzebowanie", "Demand"),
        ...coverage(points, (p) => Date.parse(p.end) <= now && p.demandMw !== null),
      }
    : null;
  return {
    generation,
    demand,
    peak,
    minimum,
    share: renewableEnergyShare(renewable),
    solarCount: solarValues.length,
    priceCount: prices.length,
    renewableCount: renewable.length,
    peaks: readings(points, (p) => solar(p) && p.generation.solar === peak, true),
    minima: readings(points, (p) => price(p) && p.rcePlnMwh === minimum, false),
    combinedPeak,
    combinedCount: combined.length,
    contributors: readings(
      points,
      pseGeneration
        ? (p) => combinedPeak !== null && complete(p) && windAndSolar(p) === combinedPeak
        : eligible,
      true,
    ),
    feeds: [
      generation,
      ...(demand ? [demand] : []),
      { name: t("Rynkowa cena energii", "Market price"), ...coverage(points, price) },
      {
        name: t("Saldo przepływów", "Net cross-border flow"),
        ...coverage(points, (p) => p.netImportMw !== null),
      },
      {
        name: t("Energetyczny Kompas PSE", "PSE Energy Compass"),
        ...coverage(points, (p) => p.guidance !== null, guidanceHourInterval),
      },
    ],
  };
}

export type DaySummary = ReturnType<typeof summarize>;
