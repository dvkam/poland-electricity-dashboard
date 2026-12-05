import type { MouseEvent } from "react";

export type TriggerPoint = { x: number; y: number } | null;
export type TriggerClick = MouseEvent<HTMLButtonElement>;

// Keyboard and assistive activation have detail zero and keep their immediate response.
export function triggerPoint(event: MouseEvent<HTMLElement>): TriggerPoint {
  if (event.detail === 0) return null;
  const box = event.currentTarget.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

export function reveal(panel: HTMLElement, origin: TriggerPoint) {
  for (const animation of panel.getAnimations()) {
    if (animation.id === "trigger-reveal") animation.cancel();
  }
  if (!origin || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    panel.style.removeProperty("transform-origin");
    return;
  }
  const box = panel.getBoundingClientRect();
  const style = getComputedStyle(panel);
  panel.style.transformOrigin = `${origin.x - box.left}px ${origin.y - box.top}px`;
  panel.animate(
    [
      { transform: "scale(.975)", opacity: 0.8 },
      { transform: "scale(1)", opacity: 1 },
    ],
    {
      id: "trigger-reveal",
      duration: parseFloat(style.getPropertyValue("--reveal-duration-ms")),
      easing: style.getPropertyValue("--reveal-easing").trim(),
    },
  );
}
