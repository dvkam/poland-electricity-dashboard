import { z } from "zod/mini";
import { sourceSchema } from "./data";
import type { TriggerPoint } from "./triggerMotion";

const disclosureList = ["borders", "coverage", "solar", "renewables", "prices"] as const;
const disclosures = z.enum(disclosureList);
const destinations = z.enum(["home", "overview", "stories", "compass"]);
const source = sourceSchema.shape.id;
const command = <T extends string, S extends Record<string, z.ZodMiniType>>(type: T, shape: S) =>
  z.strictObject({ ...shape, type: z.literal(type) });

export const commandSchema = z.discriminatedUnion("type", [
  command("language.set", { language: z.enum(["pl", "en"]) }),
  command("date.set", { date: z.iso.date() }),
  command("date.previous", {}),
  command("date.next", {}),
  command("date.today", {}),
  command("day.refresh", {}),
  command("day.retry", {}),
  command("interval.select", {
    index: z.int().check(z.nonnegative()),
    focus: z.optional(z.enum(["timeline", "price"])),
  }),
  command("interval.preview", { index: z.int().check(z.nonnegative()) }),
  command("interval.cancel", {}),
  command("interval.latest", {}),
  command("interval.share", {}),
  command("timeline.view", { view: z.enum(["mix", "demand"]) }),
  command("tariff.select", { tariff: z.enum(["G11", "G12", "dynamic", "PV"]) }),
  command("disclosure.set", { id: disclosures, open: z.boolean() }),
  command("evidence.open", { source: z.optional(source) }),
  command("evidence.close", {}),
  command("csv.download", {}),
  command("navigate", { to: destinations, newTab: z.optional(z.boolean()) }),
  command("source.open", { source, link: z.enum(["provider", "endpoint", "demand"]) }),
]);

export type Command = z.infer<typeof commandSchema>;
export type DisclosureId = z.infer<typeof disclosures>;
export const disclosureIds = [...disclosureList];
export const commands = Object.freeze(
  commandSchema.def.options.map((entry) => entry.shape.type.def.values[0]),
);
export const navigation = {
  overview: "#main",
  stories: "#stories-heading",
  compass: "https://www.energetycznykompas.pl/",
} as const;

export function homeHref() {
  return window.location.origin + window.location.pathname;
}

export type CommandResult = { ok: true } | { ok: false; error: string };
export type Dispatch = (
  command: Command,
  options?: { origin?: TriggerPoint; trigger?: HTMLButtonElement; onPreviewEnd?: () => void },
) => CommandResult;

export type EvidenceRequest =
  | { mode: "general"; origin: TriggerPoint }
  | { mode: "source"; source: z.infer<typeof source>; origin: TriggerPoint };

export type ViewState = {
  view: "mix" | "demand";
  tariff: Extract<Command, { type: "tariff.select" }>["tariff"] | null;
  disclosures: Record<DisclosureId, boolean>;
  evidence: EvidenceRequest | null;
  origins: Partial<Record<DisclosureId | "timeline" | "tariff", TriggerPoint>>;
};

export const initialView: ViewState = {
  view: "mix",
  tariff: null,
  disclosures: { borders: false, coverage: false, solar: false, renewables: false, prices: false },
  evidence: null,
  origins: {},
};

export function reduceView(state: ViewState, action: Command, origin: TriggerPoint): ViewState {
  switch (action.type) {
    case "timeline.view":
      if (state.view === action.view) return state;
      return { ...state, view: action.view, origins: { ...state.origins, timeline: origin } };
    case "tariff.select":
      if (state.tariff === action.tariff) return state;
      return { ...state, tariff: action.tariff, origins: { ...state.origins, tariff: origin } };
    case "disclosure.set":
      return {
        ...state,
        disclosures: { ...state.disclosures, [action.id]: action.open },
        origins: { ...state.origins, [action.id]: origin },
      };
    case "evidence.open":
      return {
        ...state,
        evidence: action.source
          ? { mode: "source", source: action.source, origin }
          : { mode: "general", origin },
      };
    case "evidence.close":
      return { ...state, evidence: null };
    default:
      return state;
  }
}

export type DashboardState = {
  language: import("./language").Language;
  date: string;
  loading: boolean;
  error: string | null;
  intervalCount: number;
  selectedInterval: number | null;
  latestInterval: number | null;
  followingLatest: boolean;
  view: ViewState["view"];
  tariff: ViewState["tariff"];
  disclosures: ViewState["disclosures"];
  evidence: { source: z.infer<typeof source> | null } | null;
};

export type DashboardApi = {
  dispatch(command: Command): CommandResult;
  getState(): DashboardState;
  subscribe(listener: (state: DashboardState) => void): () => void;
  commands: typeof commands;
};

declare global {
  interface Window {
    dashboard: DashboardApi;
  }
}
