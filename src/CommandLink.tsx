import type { MouseEvent, ReactNode } from "react";
import type { Command, Dispatch } from "./commands";

type InternalLink = {
  command: { type: "navigate"; to: "home" | "overview" | "stories"; newTab?: false };
  external?: false;
};

type ExternalLink = {
  command:
    | Extract<Command, { type: "source.open" | "interval.share" }>
    | { type: "navigate"; to: "compass"; newTab?: boolean };
  external: true;
};

export type CommandLinkProps = (InternalLink | ExternalLink) & {
  dispatch: Dispatch;
  href: string;
  children: ReactNode;
  className?: string;
  label?: string;
};

export function CommandLink({
  command,
  dispatch,
  href,
  children,
  className,
  label,
  external,
}: CommandLinkProps) {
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
