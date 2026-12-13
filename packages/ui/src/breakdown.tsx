import { useId } from "react";
import {
  amount,
  extent,
  type Format,
  fraction,
  percent,
  recorded,
  round,
} from "./chart-data.js";
import { Patterns, paint, SymbolKey } from "./chart-marks.js";

export type BreakdownItem = {
  key?: string | number;
  label: string;
  value: number | null;
};

export function Breakdown({
  label,
  items,
  variant = "bar",
  formatValue,
  empty = "No data.",
}: {
  label: string;
  items: readonly BreakdownItem[];
  variant?: "bar" | "pie" | "donut" | "list";
  formatValue?: Format;
  empty?: string;
}) {
  const id = useId();
  if (!items.length) return <p>{empty}</p>;
  const { min, max } = extent(items.map((item) => item.value));
  const total = items.reduce(
    (sum, item) => (recorded(item.value) ? sum + item.value : sum),
    0,
  );
  // Signed values do not express shares of a whole. Use labelled rows when
  // the categories would exceed the number of distinct patterns, too.
  const list =
    variant === "list" ||
    items.length > 4 ||
    min < 0 ||
    !(total > 0) ||
    !recorded(total);
  const zero = fraction(0, min, max);
  const ring = variant === "donut";
  let next = 0;
  return (
    <figure
      className="ui-breakdown"
      aria-label={label}
      data-view={list ? "list" : variant}
    >
      {!list && (
        <svg
          aria-hidden
          viewBox={variant === "bar" ? undefined : "0 0 100 100"}
        >
          <Patterns id={id} count={items.length} />
          {items.map(({ key, label, value }, i) => {
            if (!recorded(value) || value <= 0) return null;
            const part = (value / total) * 100;
            const start = next;
            next += part;
            if (variant === "bar")
              return (
                <rect
                  key={key ?? label}
                  x={percent(start)}
                  width={percent(part)}
                  height="100%"
                  fill={paint(id, i)}
                />
              );
            return (
              <circle
                key={key ?? label}
                cx="50"
                cy="50"
                r={ring ? 40 : 24.5}
                fill="none"
                pathLength="100"
                stroke={paint(id, i)}
                strokeWidth={ring ? 17 : 49}
                strokeDasharray={`${round(part)} ${round(100 - part)}`}
                strokeDashoffset={round(25 - start)}
              />
            );
          })}
        </svg>
      )}
      <dl>
        {items.map(({ key, label, value }, i) => {
          const end = recorded(value) ? fraction(value, min, max) : zero;
          return (
            <div key={key ?? label}>
              <dt>
                {!list && <SymbolKey pattern={id} index={i} />}
                <span>{label}</span>
              </dt>
              <dd>
                {amount(value, formatValue)}
                {list && (
                  <span aria-hidden className="ui-breakdown-bar">
                    <span
                      style={{
                        left: percent(Math.min(zero, end) * 100),
                        width: percent(Math.abs(end - zero) * 100),
                      }}
                    />
                    {min < 0 && <i style={{ left: percent(zero * 100) }} />}
                  </span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </figure>
  );
}
