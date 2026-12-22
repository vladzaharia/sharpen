import { useId } from "react";
import type { Tone } from "./badge.js";
import { useChangeMotion } from "./motion.js";

type Reading = {
  label: string;
  max?: number;
  value?: number;
  /** Visible and spoken units, e.g. "4 of 8 skaters". */
  valueText?: string;
  id?: string;
};

function measure(value: number, min: number, max: number) {
  if (![min, max, value, max - min].every(Number.isFinite) || max <= min)
    throw new RangeError("Use a finite reading and a positive range.");
  return Math.max(min, Math.min(max, value));
}

function Rail({ fill, held }: { fill?: number; held?: number }) {
  return (
    <span className="ui-progress-rail" aria-hidden>
      <span style={fill == null ? undefined : { inlineSize: `${fill}%` }} />
      {held != null && held > 0 && (
        <i style={{ inlineSize: `${held}%`, insetInlineStart: `${fill}%` }} />
      )}
    </span>
  );
}

function Ring({ fill }: { fill?: number }) {
  return (
    <svg
      className="ui-progress-ring"
      aria-hidden
      viewBox="0 0 64 64"
      fill="none"
      strokeWidth={6}
    >
      <circle cx={32} cy={32} r={28} />
      <circle
        cx={32}
        cy={32}
        r={28}
        pathLength={100}
        transform="rotate(-90 32 32)"
        stroke="currentColor"
        strokeDasharray={`${fill ?? 28} 100`}
      />
    </svg>
  );
}

/** Keep the native element as the single source of range semantics. Its
 * visual equivalent supports matching line and ring styles in every engine. */
export function Progress({
  id,
  label,
  value,
  max = 100,
  valueText,
  shape = "line",
}: Reading & { shape?: "line" | "ring" }) {
  const caption = useId();
  const reading = measure(value ?? 0, 0, max);
  const amount = value == null ? undefined : reading;
  const fill = amount == null ? undefined : (amount / max) * 100;
  const text =
    fill == null
      ? undefined
      : (valueText ??
        `${amount === max ? 100 : Math.min(99, Math.round(fill))}%`);
  const detail = useChangeMotion<HTMLSpanElement>(text, "count");
  return (
    <div
      className="ui-progress"
      data-shape={shape}
      data-indeterminate={amount == null || undefined}
    >
      <span className="ui-progress-label" id={caption} aria-hidden>
        {label}
      </span>
      <progress
        className="sr-only"
        id={id}
        aria-labelledby={caption}
        value={amount}
        max={max}
        aria-valuetext={text}
      />
      {text != null && (
        <span className="ui-progress-value" ref={detail} aria-hidden>
          {text}
        </span>
      )}
      {shape === "ring" ? <Ring fill={fill} /> : <Rail fill={fill} />}
    </div>
  );
}

/** A bounded quantity, e.g. room occupancy. Tone is a caller's judgement
 * about the quantity. A large number isn't always a good outcome. */
export function Meter({
  id,
  label,
  value,
  min = 0,
  max = 100,
  valueText,
  tone,
  held,
}: Reading & {
  value: number;
  min?: number;
  tone?: Tone;
  /** Set aside beyond the value, drawn as an outline. Say it in valueText. */
  held?: number;
}) {
  const caption = useId();
  const amount = measure(value, min, max);
  const text =
    valueText ?? (min === 0 ? `${amount} of ${max}` : String(amount));
  const detail = useChangeMotion<HTMLSpanElement>(text, "count");
  return (
    <div className="ui-progress" data-status-tone={tone}>
      <span className="ui-progress-label" id={caption} aria-hidden>
        {label}
      </span>
      <meter
        className="sr-only"
        id={id}
        aria-labelledby={caption}
        value={amount}
        min={min}
        max={max}
        aria-valuetext={text}
      />
      <span className="ui-progress-value" ref={detail} aria-hidden>
        {text}
      </span>
      <Rail
        fill={((amount - min) / (max - min)) * 100}
        held={
          held == null
            ? undefined
            : ((measure(amount + held, min, max) - amount) / (max - min)) * 100
        }
      />
    </div>
  );
}
