import type { MouseEvent, ReactNode } from "react";
import type { Command, Dispatch } from "./commands";

type Props = {
  command: Extract<Command, { type: "navigate" | "source.open" | "interval.share" }>;
  dispatch: Dispatch;
  href: string;
  children: ReactNode;
  className?: string;
  label?: string;
  external?: boolean;
};

export function CommandLink({
  command,
  dispatch,
  href,
  children,
  className,
  label,
  external,
}: Props) {
  function activate(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    event.preventDefault();
    dispatch(command);
  }
  return (
    <a
      href={href}
      className={className}
      aria-label={label}
      target={external ? "_blank" : undefined}
      rel={external ? "noreferrer" : undefined}
      data-command={command.type}
      onClick={activate}
    >
      {children}
    </a>
  );
}
