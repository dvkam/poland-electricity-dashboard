import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { useLabels } from "./labels";
import type { SourceId } from "./data";
import type { TriggerClick } from "./triggerMotion";

export type StatProps = {
  title: string;
  value: number | null;
  digits: number;
  unit: string;
  detail: string;
  icon: ReactNode;
  source: SourceId;
  tone?: "default" | "renewable";
  period?: string | undefined;
  onOpen: (event: TriggerClick, source: SourceId) => void;
};

export function Stat({
  title,
  value,
  digits,
  unit,
  detail,
  icon,
  source,
  tone = "default",
  period,
  onOpen,
}: StatProps) {
  const { numberLabel } = useLabels();
  return (
    <button
      type="button"
      className={`stat panel ${tone === "renewable" ? "stat-renewable" : ""}`}
      data-command="evidence.open"
      onClick={(event) => onOpen(event, source)}
    >
      <span className="stat-heading">
        {title}
        <span className="stat-icon">{icon}</span>
      </span>
      <span className="stat-value">
        {numberLabel(value, digits)}
        <small>{unit}</small>
      </span>
      {period && <span className="stat-detail">{period}</span>}
      <span className="stat-detail">
        {detail}
        <ArrowUpRight size={14} />
      </span>
    </button>
  );
}
