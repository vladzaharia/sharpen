import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { Button, IconButton } from "./buttons.js";

type Props = {
  primaryLabel: string;
  secondaryLabel: string;
  primary: ReactNode;
  secondary: ReactNode;
  size?: number;
  defaultSize?: number;
  onSizeChange?: (percent: number) => void;
};
function bounded(percent: number) {
  if (!Number.isFinite(percent)) return 40;
  if (percent < 10) return 0;
  return Math.max(20, Math.min(80, Math.round(percent)));
}

/** The primary pane collapses to zero, then resumes at its last open
 * width. Small screens keep their own disclosure state and both panes. */
export function SplitPane({
  primaryLabel,
  secondaryLabel,
  primary,
  secondary,
  size,
  defaultSize = 40,
  onSizeChange,
}: Props) {
  const id = useId();
  const panes = useRef<HTMLDivElement>(null);
  const [local, update] = useState(defaultSize);
  const [shown, show] = useState(true);
  const width = bounded(size ?? local);
  const last = useRef(width || 40);
  const drag = useRef<{
    id: number;
    initial: number;
    start: number;
    scale: number;
  } | null>(null);
  function change(value: number) {
    const next = bounded(value);
    if (next === width) return;
    if (!next) last.current = width;
    if (size === undefined) update(next);
    onSizeChange?.(next);
  }
  function step(by: number) {
    change(by < 0 && width <= 20 ? 0 : by > 0 && !width ? 20 : width + by);
  }
  return (
    <div className="ui-split">
      <Button
        className="ui-split-trigger"
        aria-expanded={shown}
        aria-controls={id}
        onClick={() => show(!shown)}
      >
        {shown ? (
          <ChevronDown size={17} aria-hidden />
        ) : (
          <ChevronRight size={17} aria-hidden />
        )}
        {primaryLabel}
      </Button>
      <div
        ref={panes}
        className="ui-split-panes"
        data-closed={!width || undefined}
        data-folded={!shown || undefined}
        style={{
          gridTemplateColumns: `minmax(0,${width}fr) var(--control-height) minmax(0,${100 - width}fr)`,
        }}
      >
        <section aria-label={primaryLabel} id={id} className="ui-split-first">
          <h3>{primaryLabel}</h3>
          {primary}
        </section>
        <div className="ui-split-rail">
          <IconButton
            variant="quiet"
            label={`Shrink ${primaryLabel}`}
            aria-disabled={width === 0}
            onClick={() => step(-5)}
          >
            <ChevronLeft size={17} aria-hidden />
          </IconButton>
          <hr
            className="ui-divider"
            tabIndex={0}
            aria-label={primaryLabel}
            aria-controls={id}
            aria-orientation="vertical"
            aria-valuemin={0}
            aria-valuemax={80}
            aria-valuenow={width}
            aria-valuetext={width ? `${width}%` : "Collapsed"}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                const rtl =
                  getComputedStyle(event.currentTarget).direction === "rtl";
                step((event.key === "ArrowRight") !== rtl ? 5 : -5);
              } else if (event.key === "Home") change(0);
              else if (event.key === "End") change(80);
              else if (event.key === "Enter" && !event.repeat)
                change(width ? 0 : last.current);
              else if (event.key === "Escape" && drag.current) {
                change(drag.current.initial);
                drag.current = null;
              } else return;
              event.preventDefault();
            }}
            onPointerDown={(event) => {
              if (
                event.button !== 0 ||
                !event.isPrimary ||
                !panes.current ||
                drag.current
              )
                return;
              const style = getComputedStyle(panes.current);
              const space =
                panes.current.clientWidth -
                event.currentTarget.offsetWidth -
                2 * Number.parseFloat(style.columnGap);
              if (!(space > 0)) return;
              event.currentTarget.focus({ preventScroll: true });
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = {
                id: event.pointerId,
                initial: width,
                start: event.clientX,
                scale: (style.direction === "rtl" ? -100 : 100) / space,
              };
            }}
            onPointerMove={(event) => {
              const gesture = drag.current;
              if (gesture?.id !== event.pointerId) return;
              change(
                gesture.initial +
                  (event.clientX - gesture.start) * gesture.scale,
              );
            }}
            onPointerUp={(event) => {
              if (drag.current?.id === event.pointerId) drag.current = null;
            }}
            onPointerCancel={(event) => {
              if (drag.current?.id !== event.pointerId) return;
              change(drag.current.initial);
              drag.current = null;
            }}
            onLostPointerCapture={(event) => {
              if (drag.current?.id === event.pointerId) drag.current = null;
            }}
          />
          <IconButton
            variant="quiet"
            label={`Grow ${primaryLabel}`}
            aria-disabled={width === 80}
            onClick={() => step(5)}
          >
            <ChevronRight size={17} aria-hidden />
          </IconButton>
        </div>
        <section aria-label={secondaryLabel}>
          <h3>{secondaryLabel}</h3>
          {secondary}
        </section>
      </div>
    </div>
  );
}
