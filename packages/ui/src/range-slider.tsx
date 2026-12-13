import { type ComponentProps, type PointerEvent, useRef } from "react";
import { steppedScale } from "./scaled-value.js";
import { StepActions } from "./step-actions.js";

type Bounds = readonly [number, number];

export function RangeSlider({
  label,
  value,
  onValueChange,
  min = 0,
  max: limit = 100,
  step = 1,
  format = String,
  disabled,
  name,
  className = "",
  form,
  ...props
}: Omit<ComponentProps<"fieldset">, "children"> & {
  label: string;
  value: Bounds;
  onValueChange: (value: [number, number]) => void;
  min?: number;
  max?: number;
  step?: number;
  format?: (value: number) => string;
}) {
  const drag = useRef<{ index: 0 | 1; x: number; y: number } | undefined>(
    undefined,
  );
  const first = useRef<HTMLInputElement>(null);
  const last = useRef<HTMLInputElement>(null);
  const { bounded, max } = steppedScale(min, limit, step);
  const low = bounded(value[0]);
  const high = Math.max(low, bounded(value[1]));
  const percent = (n: number) => `${(100 * (n - min)) / (max - min)}%`;
  function change(index: 0 | 1, next: number) {
    if (disabled) return;
    const n = bounded(next);
    onValueChange(
      index === 0 ? [Math.min(high, n), high] : [low, Math.max(low, n)],
    );
  }
  function position(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - rect.left) / rect.width;
    return min + (max - min) * fraction;
  }
  return (
    <fieldset
      {...props}
      className={`interval ${className}`}
      disabled={disabled}
      form={form}
    >
      <legend>{label}</legend>
      <div
        className="interval__track"
        dir="ltr"
        onPointerDown={(event) => {
          if (
            event.button !== 0 ||
            !event.isPrimary ||
            first.current?.matches(":disabled")
          )
            return;
          event.preventDefault();
          const next = position(event);
          const index = next < (low + high) / 2 ? 0 : 1;
          drag.current = { index, x: event.clientX, y: event.clientY };
          (index === 0 ? first : last).current?.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          if (event.pointerType !== "touch") change(index, next);
        }}
        onPointerMove={(event) => {
          if (
            !drag.current ||
            !event.currentTarget.hasPointerCapture(event.pointerId)
          )
            return;
          const { x, y, index } = drag.current;
          // A vertical swipe scrolls the page without editing either bound.
          if (
            event.pointerType === "touch" &&
            Math.abs(event.clientX - x) <= Math.abs(event.clientY - y)
          )
            return;
          change(index, position(event));
        }}
        onPointerUp={(event) => {
          if (drag.current && event.pointerType === "touch")
            change(drag.current.index, position(event));
        }}
        onLostPointerCapture={() => {
          drag.current = undefined;
        }}
      >
        <span
          className="interval__bar"
          aria-hidden
          style={{ left: percent(low), width: percent(high - low + min) }}
        />
        {([0, 1] as const).map((index) => {
          const n = index ? high : low;
          return (
            <span
              key={index}
              className="interval__thumb"
              style={{ left: percent(n) }}
            >
              <input
                ref={index ? last : first}
                type="range"
                min={index ? low : min}
                max={index ? max : high}
                step={step}
                value={n}
                name={name}
                form={form}
                aria-label={`${index ? "Maximum" : "Minimum"} ${label}`}
                aria-valuetext={format(n)}
                onChange={(event) =>
                  change(index, event.currentTarget.valueAsNumber)
                }
              />
            </span>
          );
        })}
      </div>
      <div className="spread">
        {([0, 1] as const).map((index) => {
          const n = index ? high : low;
          const side = index ? "Maximum" : "Minimum";
          return (
            <div key={index} className="interval__limit">
              <span>
                {side} <strong>{format(n)}</strong>
              </span>
              <StepActions
                label={`${side.toLowerCase()} ${label}`}
                decrease={
                  n > (index ? low : min)
                    ? () => change(index, n - step)
                    : undefined
                }
                increase={
                  n < (index ? max : high)
                    ? () => change(index, n + step)
                    : undefined
                }
              />
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
