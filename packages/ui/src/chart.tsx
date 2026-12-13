import { type PointerEvent, useId, useMemo, useRef, useState } from "react";
import {
  amount,
  type ChartSeries,
  extent,
  type Format,
  paths,
  percent,
  plot,
  recorded,
} from "./chart-data.js";
import { Dot, dash, ink, Patterns, paint, SymbolKey } from "./chart-marks.js";
import { Table } from "./layout.js";
import { Disclosure } from "./sections.js";

type Plot = ReturnType<typeof plot>;

function Bars({ id, model }: { id: string; model: Plot }) {
  const { lines, y, width, slots } = model;
  return lines.map(
    ({ item, index, points, slot }) =>
      item.kind === "bar" && (
        <g key={item.label} fill={paint(id, index)}>
          {points.map((d) => {
            if (!d) return null;
            const top = y(d.total);
            const base = y(d.base);
            const x = d.x + (slot - slots / 2) * width;
            return top === base ? (
              <line
                key={d.x}
                x1={percent(x)}
                x2={percent(x + width)}
                y1={percent(base)}
                y2={percent(base)}
                stroke={ink(index)}
                strokeWidth="2"
              />
            ) : (
              <rect
                key={d.x}
                x={percent(x)}
                y={percent(Math.min(top, base))}
                width={percent(width)}
                height={percent(Math.abs(top - base))}
                stroke={ink(index)}
                strokeWidth="1"
              />
            );
          })}
        </g>
      ),
  );
}

function Traces({ model, selected }: { model: Plot; selected: number }) {
  return model.lines.map(({ item, index, points }) => {
    if (item.kind === "bar") return null;
    const data = points.map((d) => d && { x: d.x, y: model.y(d.total) });
    const dots = item.kind === "dot";
    const sizes = dots ? item.size?.values : undefined;
    const max = sizes && extent(sizes).max;
    return (
      <g key={item.label}>
        {!dots && (
          <svg
            aria-hidden
            width="100%"
            height="100%"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            overflow="visible"
          >
            {item.kind === "area" && (
              <path
                d={paths(data, model.y(0))}
                fill={ink(index)}
                fillOpacity=".2"
              />
            )}
            {model.slots > 0 && (
              <path
                d={paths(data)}
                fill="none"
                stroke="var(--ground)"
                strokeWidth={5}
                vectorEffect="non-scaling-stroke"
              />
            )}
            <path
              d={paths(data)}
              fill="none"
              stroke={ink(index)}
              strokeDasharray={dash(index)}
              strokeWidth="2.5"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
        {data.map((point, i) => {
          if (!point) return null;
          if (
            !dots &&
            data.length > 40 &&
            selected !== i &&
            data[i - 1] &&
            data[i + 1]
          )
            return null;
          const size = sizes?.[i];
          const radius =
            recorded(size) && size > 0 && max
              ? Math.max(3, Math.sqrt(size / max) * 15)
              : 4;
          return <Dot key={point.x} {...point} index={index} radius={radius} />;
        })}
      </g>
    );
  });
}

function ticks({ min, max }: Plot) {
  const mid = max / 2 + min / 2;
  return min < 0 && max > 0
    ? [max, 0, min]
    : Number.isInteger(mid) && mid !== min && mid !== max
      ? [max, mid, min]
      : [max, min];
}

export function Chart({
  label,
  labels,
  series,
  category = "Period",
  formatLabel,
  formatValue,
  summary,
  empty = "No data.",
  index,
  onIndexChange,
}: {
  label: string;
  labels: readonly (string | number)[];
  series: readonly ChartSeries[];
  category?: string;
  formatLabel?: (name: string | number) => string;
  formatValue?: Format;
  summary?: string;
  empty?: string;
  /** One-based sample selected for the readout. */
  index?: number;
  onIndexChange?: (index: number) => void;
}) {
  const id = useId();
  const range = useRef<HTMLInputElement>(null);
  const [position, setPosition] = useState<number>();
  // Keep formatting and the full table out of the pointer-move path.
  const { model, names, readouts, table } = useMemo(() => {
    const model = plot(labels, series);
    const names = labels.map((x) => (formatLabel ? formatLabel(x) : String(x)));
    const readouts = labels.map((_, row) =>
      series.map((item) => {
        const v = amount(item.values[row], formatValue);
        return item.kind === "dot" && item.size
          ? `${v} · ${item.size.label} ${amount(item.size.values[row])}`
          : v;
      }),
    );
    const table = (
      <Table
        label={label}
        headers={[category, ...series.map((s) => s.label)]}
        numeric={series.map((_, i) => i + 1)}
        rows={readouts.map((row, i) => ({
          key: `${i}:${names[i]}`,
          cells: [names[i], ...row],
        }))}
      />
    );
    return { model, names, readouts, table };
  }, [label, labels, series, category, formatLabel, formatValue]);
  if (!model.any) return <p>{empty}</p>;
  const count = labels.length;
  const requested = index ?? position;
  const selected = recorded(requested)
    ? Math.min(count, Math.max(1, Math.round(requested))) - 1
    : count - 1;
  const short =
    count <= 7 &&
    labels.every(
      (v, i) =>
        String(v).length <= 3 &&
        (!i || (model.xs[i] ?? 0) - (model.xs[i - 1] ?? 0) > 12),
    );
  // Four patterns are available. Do not repeat them on the same plot.
  if (series.length > 4) {
    return (
      <figure aria-label={label} className="ui-chart">
        {summary && <figcaption>{summary}</figcaption>}
        {table}
      </figure>
    );
  }
  const current = readouts[selected] ?? [];
  const description = [
    names[selected],
    ...series.map((item, i) => `${item.label} ${current[i]}`),
  ].join(", ");
  function select(next: number) {
    if (next === selected + 1) return;
    if (index === undefined) setPosition(next);
    onIndexChange?.(next);
  }
  function choose(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const target = ((event.clientX - bounds.left) / bounds.width) * 100;
    let closest = 0;
    let distance = Infinity;
    model.xs.forEach((x, i) => {
      if (Math.abs(target - x) < distance) {
        closest = i;
        distance = Math.abs(target - x);
      }
    });
    select(closest + 1);
  }
  const marks = ticks(model);
  return (
    <figure aria-label={label} className="ui-chart">
      {summary && <figcaption>{summary}</figcaption>}
      <div className="ui-chart-axis" dir="ltr">
        <div className="ui-chart-ticks" aria-hidden>
          {marks.map((v, i) => {
            const y = model.y(v);
            if (i && i < marks.length - 1 && (y < 17 || y > 83)) return null;
            return (
              <span key={v} style={{ top: percent(y) }}>
                {amount(v, formatValue)}
              </span>
            );
          })}
        </div>
        <div
          className="ui-chart-plot"
          onPointerDown={(event) => {
            if (
              event.button ||
              !event.isPrimary ||
              !range.current ||
              range.current.matches(":disabled")
            )
              return;
            event.preventDefault();
            range.current.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            choose(event);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              choose(event);
          }}
        >
          <svg width="100%" height="100%" aria-hidden>
            <Patterns id={id} count={series.length} />
            {marks.map((v) => (
              <line
                key={v}
                x2="100%"
                y1={percent(model.y(v))}
                y2={percent(model.y(v))}
                stroke={v === 0 ? "var(--line-strong)" : "var(--line)"}
              />
            ))}
            <Bars model={model} id={id} />
            {count > 1 &&
              ["var(--ground)", "var(--ink)"].map((stroke, i) => (
                <line
                  key={stroke}
                  className="ui-chart-cursor"
                  x1={percent(model.xs[selected] ?? 0)}
                  x2={percent(model.xs[selected] ?? 0)}
                  y2="100%"
                  stroke={stroke}
                  strokeDasharray="3 4"
                  strokeWidth={i ? 2 : 4}
                />
              ))}
            <Traces model={model} selected={selected} />
          </svg>
          {count > 1 && (
            <input
              type="range"
              min={1}
              max={count}
              value={selected + 1}
              ref={range}
              aria-label={label}
              aria-valuetext={description}
              onChange={(event) => select(event.currentTarget.valueAsNumber)}
            />
          )}
        </div>
        {count > 1 && (
          <div className="ui-chart-limits" aria-hidden>
            {labels.map((name, i) => {
              if (!short && i > 0 && i < count - 1) return null;
              return (
                <span
                  key={`${model.xs[i]}:${name}`}
                  data-position={short || undefined}
                  data-selected={i === selected || undefined}
                  style={{ left: percent(model.xs[i] ?? 0) }}
                >
                  {name}
                </span>
              );
            })}
          </div>
        )}
      </div>
      <div className="ui-chart-legend">
        <strong>{names[selected]}</strong>
        {series.map((item, i) => (
          <span key={item.label}>
            <SymbolKey
              index={i}
              pattern={item.kind === "bar" ? id : undefined}
            />
            <span>
              {item.label} <b>{current[i]}</b>
            </span>
          </span>
        ))}
      </div>
      <Disclosure summary="Data table">{table}</Disclosure>
    </figure>
  );
}
