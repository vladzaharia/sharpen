import { type ComponentProps, type PointerEvent, useId } from "react";
import { steppedScale } from "./scaled-value.js";
import { StepActions } from "./step-actions.js";

export function Dial({
  label,
  value,
  onValueChange,
  mode = "knob",
  min = 0,
  max: limit = mode === "angle" ? 360 : 100,
  step = 1,
  format = mode === "angle" ? (n) => `${n}°` : String,
  disabled,
  className = "",
  id,
  ...props
}: Omit<
  ComponentProps<"input">,
  "type" | "value" | "defaultValue" | "min" | "max" | "step" | "children"
> & {
  label: string;
  value: number;
  onValueChange: (value: number) => void;
  mode?: "knob" | "angle";
  min?: number;
  max?: number;
  step?: number;
  format?: (value: number) => string;
}) {
  const autoId = useId();
  const control = id ?? autoId;
  const { bounded, max } = steppedScale(min, limit, step);
  const current = bounded(value);
  const start = mode === "angle" ? -90 : 135;
  const sweep = mode === "angle" ? 360 : 270;
  const angle = (sweep * (current - min)) / (max - min);
  function point(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left - rect.width / 2;
    const y = event.clientY - rect.top - rect.height / 2;
    if (Math.hypot(x, y) < rect.width / 12) return;
    const degrees = ((Math.atan2(y, x) * 180) / Math.PI - start + 360) % 360;
    const turn =
      mode === "angle" && degrees >= 360 - (180 * step) / (max - min)
        ? 0
        : degrees > (sweep + 360) / 2
          ? 0
          : Math.min(sweep, degrees);
    onValueChange(bounded(min + ((max - min) * turn) / sweep));
  }
  return (
    <div className="field rotary">
      <label htmlFor={control}>{label}</label>
      <div className="rotary__body">
        <div
          className="rotary__face"
          onPointerDown={(event) => {
            const input = event.currentTarget.querySelector("input");
            if (
              !input ||
              event.button !== 0 ||
              !event.isPrimary ||
              input.matches(":disabled")
            )
              return;
            // Keep the native range for keyboard and assistive technology.
            // For pointers follow the angle instead of its horizontal axis.
            event.preventDefault();
            input.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            point(event);
          }}
          onPointerMove={(event) => {
            if (
              !disabled &&
              event.currentTarget.hasPointerCapture(event.pointerId)
            )
              point(event);
          }}
        >
          <svg viewBox="0 0 80 80" aria-hidden>
            <g transform={`rotate(${start} 40 40)`}>
              <circle
                cx="40"
                cy="40"
                r="34"
                fill="none"
                pathLength="360"
                stroke="var(--line-strong)"
                strokeWidth="4"
                strokeDasharray={`${sweep} 360`}
              />
              <circle
                cx="40"
                cy="40"
                r="34"
                fill="none"
                pathLength="360"
                stroke="currentColor"
                strokeWidth="4"
                strokeDasharray={`${angle} 360`}
              />
              <path
                d="M40 40H66"
                stroke="currentColor"
                strokeWidth="5"
                strokeLinecap="round"
                transform={`rotate(${angle} 40 40)`}
              />
            </g>
          </svg>
          <input
            {...props}
            className={className}
            type="range"
            id={control}
            min={min}
            max={max}
            step={step}
            value={current}
            disabled={disabled}
            aria-valuetext={format(current)}
            onChange={(event) => {
              props.onChange?.(event);
              onValueChange(event.currentTarget.valueAsNumber);
            }}
          />
        </div>
        <div className="rotary__value">
          <output htmlFor={control}>{format(current)}</output>
          <StepActions
            label={label}
            disabled={disabled}
            decrease={
              current > min
                ? () => onValueChange(bounded(current - step))
                : undefined
            }
            increase={
              current < max
                ? () => onValueChange(bounded(current + step))
                : undefined
            }
          />
        </div>
      </div>
    </div>
  );
}
