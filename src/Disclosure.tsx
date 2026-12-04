import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { reveal, triggerPoint } from "./triggerMotion";
import type { DisclosureId, Dispatch, ViewState } from "./commands";

type Props = {
  id: DisclosureId;
  variant: "summary-coverage" | "summary-intervals" | "border-readings";
  label: string;
  children: ReactNode;
  ui: ViewState;
  dispatch: Dispatch;
};

export function Disclosure({ id, variant, label, children, ui, dispatch }: Props) {
  const open = ui.disclosures[id];
  const origin = ui.origins[id];
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open && panel.current) reveal(panel.current, origin ?? null);
  }, [open, origin]);
  return (
    <details className={variant} open={open}>
      <summary
        data-command="disclosure.set"
        onClick={(e) => {
          e.preventDefault();
          dispatch({ type: "disclosure.set", id, open: !open }, { origin: triggerPoint(e) });
        }}
      >
        {label}
      </summary>
      {open && <div ref={panel}>{children}</div>}
    </details>
  );
}
