import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { reveal, triggerPoint } from "./triggerMotion";
import type { TriggerPoint } from "./triggerMotion";

type Props = {
  variant: "summary-coverage" | "summary-intervals" | "border-readings";
  label: string;
  children: ReactNode;
};

export function Disclosure({ variant, label, children }: Props) {
  const [open, setOpen] = useState(false);
  const origin = useRef<TriggerPoint>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open && panel.current) reveal(panel.current, origin.current);
  }, [open]);
  return (
    <details className={variant} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary
        onClick={(e) => {
          origin.current = triggerPoint(e);
        }}
      >
        {label}
      </summary>
      {open && <div ref={panel}>{children}</div>}
    </details>
  );
}
