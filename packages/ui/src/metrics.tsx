import type { ComponentProps } from "react";
import {
  amount,
  extent,
  type Format,
  fraction,
  paths,
  percent,
  recorded,
  round,
  type Samples,
} from "./chart-data.js";
import { useChangeMotion } from "./motion.js";

export function Metric({
  label,
  value,
  formatValue,
  className = "",
  children,
  ...props
}: ComponentProps<"span"> & {
  label: string;
  value: number | null;
  formatValue?: Format;
}) {
  const text = amount(value, formatValue);
  const ref = useChangeMotion<HTMLElement>(text, "count");
  return (
    <span {...props} className={`ui-metric ${className}`}>
      <strong ref={ref}>{text}</strong>
      <span>{label}</span>
      {children}
    </span>
  );
}

export function Trend({
  change,
  comparison,
  formatValue,
}: {
  change: number | null;
  comparison: string;
  formatValue?: Format;
}) {
  return (
    <span className="ui-trend">
      <b>
        {recorded(change) && change > 0 ? "+" : ""}
        {amount(change, formatValue)}
      </b>{" "}
      {comparison}
    </span>
  );
}

export function Sparkline({
  label,
  values,
  formatValue,
}: {
  label: string;
  values: Samples;
  formatValue?: Format;
}) {
  const { any, min, max } = extent(values, false);
  if (!any) return <span>{label} · No data</span>;
  const points = values.map((value, index) =>
    recorded(value)
      ? {
          x: fraction(index, 0, values.length - 1) * 100,
          y: 100 * (1 - fraction(value, min, max)),
        }
      : null,
  );
  return (
    <svg
      className="ui-sparkline"
      role="img"
      aria-label={`${label}. ${values.map((v) => amount(v, formatValue)).join(", ")}`}
    >
      <svg
        aria-hidden
        width="100%"
        height="100%"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        overflow="visible"
      >
        <path
          d={paths(points)}
          stroke="currentColor"
          strokeWidth="2"
          fill="none"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {points.map(
        (point, i) =>
          point &&
          !points[i + 1] && (
            <circle
              key={point.x}
              cx={percent(point.x)}
              cy={percent(point.y)}
              r="3"
              fill="currentColor"
            />
          ),
      )}
    </svg>
  );
}

export function Gauge({
  label,
  value,
  min = 0,
  max,
  variant = "ring",
  formatValue,
}: {
  label: string;
  value: number | null;
  min?: number;
  max: number;
  variant?: "ring" | "arc";
  formatValue?: Format;
}) {
  const arc = variant === "arc";
  const valid = recorded(value) && recorded(min) && recorded(max) && max > min;
  const span = arc ? 50 : 100;
  if (!valid) return <span className="ui-gauge">{label} · No data</span>;
  const filled = round(fraction(value, min, max) * span);
  const text = `${amount(value, formatValue)} of ${amount(max, formatValue)}`;
  const range =
    min === 0 ? text : `${text}, minimum ${amount(min, formatValue)}`;
  return (
    <span className="ui-gauge">
      <meter
        className="sr-only"
        aria-label={label}
        min={min}
        max={max}
        value={Math.min(max, Math.max(min, value))}
        aria-valuetext={range}
      />
      <svg aria-hidden viewBox={arc ? "0 0 100 55" : "0 0 100 100"}>
        <g
          transform={arc ? "rotate(180 50 50)" : "rotate(-90 50 50)"}
          fill="none"
          strokeWidth="10"
        >
          <circle
            cx="50"
            cy="50"
            r="44"
            pathLength="100"
            stroke="var(--line-strong)"
            strokeWidth="4"
            strokeDasharray={`${span} 100`}
          />
          <circle
            cx="50"
            cy="50"
            r="44"
            pathLength="100"
            stroke="var(--accent)"
            strokeDasharray={`${filled} 100`}
          />
        </g>
      </svg>
      <span aria-hidden>
        <strong>{range}</strong> {label}
      </span>
    </span>
  );
}
