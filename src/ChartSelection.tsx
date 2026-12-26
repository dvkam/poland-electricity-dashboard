import { useCallback, useLayoutEffect, useRef } from "react";
import { intervalLabel, timeLabel } from "./data";
import type { Point } from "./data";
import type { Dispatch } from "./commands";

type Selection = {
  points: readonly Point[];
  dispatch: Dispatch;
};

export function QuarterTargets({
  points,
  dispatch,
  left,
  top,
  step,
  height,
}: Selection & { left: number; top: number; step: number; height: number }) {
  return (
    <g aria-hidden="true">
      {points.map((point, index) => (
        <rect
          key={point.start}
          className="quarter-target"
          data-quarter={point.start}
          data-command="interval.select"
          x={left + index * step}
          y={top}
          width={step}
          height={height}
          fill="transparent"
          onClick={() => dispatch({ type: "interval.select", index })}
        />
      ))}
    </g>
  );
}

export function HourTicks({
  points,
  left,
  step,
  y,
}: {
  points: readonly Point[];
  left: number;
  step: number;
  y: number;
}) {
  const every = step * 16 >= 36 ? 16 : 24;
  return points.map((point, index) =>
    index % every === 0 ? (
      <text
        key={point.start}
        x={left + (index + 0.5) * step}
        y={y}
        textAnchor="middle"
        className="axis-label"
      >
        {timeLabel(point.start)}
      </text>
    ) : null,
  );
}

export function QuarterSlider({
  points,
  dispatch,
  selected,
  id,
  label,
}: Selection & { selected: number; id: string; label: string }) {
  const chosen = points[selected];
  const drag = useRef<{ pointerId: number; index: number | null } | null>(null);
  const onPreviewEnd = useCallback(() => {
    if (drag.current) drag.current.index = null;
  }, []);
  useLayoutEffect(() => {
    function finishDrag(event: PointerEvent) {
      const pending = drag.current;
      if (!pending || event.pointerId !== pending.pointerId) return;
      drag.current = null;
      if (pending.index === null) return;
      // The browser can take over a vertical scroll that started on the slider.
      if (event.type === "pointercancel") dispatch({ type: "interval.cancel" });
      else dispatch({ type: "interval.select", index: pending.index });
    }
    window.addEventListener("pointerup", finishDrag, true);
    window.addEventListener("pointercancel", finishDrag, true);
    return () => {
      window.removeEventListener("pointerup", finishDrag, true);
      window.removeEventListener("pointercancel", finishDrag, true);
    };
  }, [dispatch]);
  return (
    <>
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="timeline-slider"
        type="range"
        min={0}
        max={points.length - 1}
        value={selected}
        data-command="interval.select"
        onPointerDown={(event) => {
          if (event.isPrimary && event.button === 0) {
            drag.current = { pointerId: event.pointerId, index: null };
          }
        }}
        onChange={(event) => {
          const index = event.currentTarget.valueAsNumber;
          if (drag.current) {
            drag.current.index = index;
            dispatch({ type: "interval.preview", index }, { onPreviewEnd });
          } else {
            dispatch({ type: "interval.select", index });
          }
        }}
        aria-valuetext={chosen ? intervalLabel(chosen) : undefined}
      />
    </>
  );
}
