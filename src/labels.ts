import { useContext } from "react";
import { LanguageContext } from "./language";
import {
  fuels,
  tariffCopy,
  numberLabel,
  flowMagnitude,
  fullTime,
  dateLabel,
  sourceDeliveryStatus,
  generationIntervalLabel,
  intervalLabel,
  observationStatus,
  fallbackInterval,
} from "./data";
import type { Fuel, Tariff, Point, Source } from "./data";

const polish = {
  fuels,
  tariffCopy,
  numberLabel,
  flowMagnitude,
  fullTime,
  dateLabel,
  sourceDeliveryStatus,
  generationIntervalLabel,
  observationStatus,
  fallbackInterval,
};
const names: Record<Fuel, string> = {
  coal: "Hard coal",
  lignite: "Lignite",
  gas: "Gas",
  wind: "Wind",
  solar: "Solar",
  hydro: "Hydro",
  biomass: "Biomass",
  storage: "Storage",
  other: "Other",
};
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "long",
  timeZone: "Europe/Warsaw",
});
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "long",
  timeZone: "Europe/Warsaw",
});
const english = {
  fuels: fuels.map((fuel) => ({ ...fuel, label: names[fuel.key], short: names[fuel.key] })),
  tariffCopy: {
    G11: {
      title: "One rate all day",
      text: "With a fixed price per kWh, running the washing machine at noon costs the same as in the evening, even if RCE falls.",
      note: "Check the energy rate per kWh on your bill.",
    },
    G12: {
      title: "Your rate depends on the time of day",
      text: "G12 has two price bands and G13 has three. Your cheapest hours may differ from the hours with the lowest RCE.",
      note: "Check the hours in your supply contract and your distributor’s tariff.",
    },
    dynamic: {
      title: "Which index does your supplier use?",
      text: "Your price may follow a different index. Even when RCE is negative, you still pay distribution charges and taxes.",
      note: "Check your contract for the pricing formula and supplier’s margin.",
    },
    PV: {
      title: "How much solar power do you use at home?",
      text: "Using your own solar power cuts what you buy from the grid. Check whether you get energy credits for exports or your supplier uses monthly RCEm or interval RCE.",
      note: "The chart covers all of Poland. Check your inverter for your own output.",
    },
  } satisfies Record<Tariff, { title: string; text: string; note: string }>,
  numberLabel: (value: number | null, digits = 1) => numberLabel(value, digits, "en-GB"),
  flowMagnitude: (value: number | null | undefined, unit: "MW" | "GW") =>
    flowMagnitude(value, unit, "en-GB"),
  fullTime: (iso: string) => timeFormat.format(new Date(iso)),
  dateLabel: (date: string) => dateFormat.format(new Date(date + "T12:00:00Z")),
  sourceDeliveryStatus: (source: Source) => {
    const { kind } = sourceDeliveryStatus(source);
    return {
      kind,
      label: {
        revalidating: "Updating saved data",
        missing: "No data from this source",
        "stale-cache": "Last available copy",
        cached: "Cached copy",
        live: "Source response",
      }[kind],
    };
  },
  generationIntervalLabel: (point: Point) => generationIntervalLabel(point, "en"),
  observationStatus: (point: Point | undefined, date: string, now: number) => {
    const { kind } = observationStatus(point, date, now);
    return {
      kind,
      label: {
        missing: "No reading",
        historical: "Historical data",
        delayed: "Delayed data",
        current: "Latest reading",
      }[kind],
    };
  },
  fallbackInterval: (points: readonly Point[], now: number) => fallbackInterval(points, now, "en"),
};
// PSE reports quarter-hour intervals. The averaging basis is unconfirmed.
function pseLabels(labels: typeof polish | typeof english, storage: string) {
  return {
    ...labels,
    fuels: labels.fuels.map((fuel) =>
      fuel.key === "storage" ? { ...fuel, label: storage, short: storage } : fuel,
    ),
    generationIntervalLabel: (point: Point) => `PSE · ${intervalLabel(point)}`,
  };
}
const polishPse = pseLabels(polish, "Elektrownie szczytowo-pompowe");
const englishPse = pseLabels(english, "Pumped storage");

export function useLabels(pseGeneration = false) {
  const pl = useContext(LanguageContext) === "pl";
  if (pseGeneration) return pl ? polishPse : englishPse;
  return pl ? polish : english;
}
