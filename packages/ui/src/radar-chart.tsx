import {
  amount,
  extent,
  type Format,
  fraction,
  type Measure,
  paths,
  percent,
  recorded,
  round,
} from "./chart-data.js";
import { Dot, dash, ink, SymbolKey } from "./chart-marks.js";
import { Table } from "./layout.js";

export function RadarChart({
  label,
  labels,
  series,
  min,
  max,
  formatValue,
  category = "Measure",
  empty = "No data.",
}: {
  label: string;
  labels: readonly string[];
  series: readonly Measure[];
  category?: string;
  min?: number;
  max?: number;
  formatValue?: Format;
  empty?: string;
}) {
  const bounds = extent(
    series.flatMap((item) => item.values.slice(0, labels.length)),
  );
  if (!bounds.any) return <p>{empty}</p>;
  const lower = recorded(min) ? Math.min(bounds.min, min) : bounds.min;
  const upper = recorded(max) ? Math.max(bounds.max, max) : bounds.max;
  function axis(index: number, radius: number) {
    const angle = (index * Math.PI * 2) / labels.length;
    return {
      x: round(50 + Math.sin(angle) * radius),
      y: round(50 - Math.cos(angle) * radius),
    };
  }
  const circle = (r: number) => `${paths(labels.map((_, i) => axis(i, r)))}Z`;
  const zero = fraction(0, lower, upper);
  const draw = labels.length >= 3 && labels.length <= 12 && series.length <= 4;
  const compact = draw && series.length <= 2;
  return (
    <figure className="ui-radar" aria-label={label}>
      {draw && (
        <div className="ui-radar-web" aria-hidden>
          <div className="ui-radar-plot">
            <svg aria-hidden width="100%" height="100%" viewBox="0 0 100 100">
              {[12, 24, 36].map((r) => (
                <path
                  key={r}
                  d={circle(r)}
                  fill="none"
                  stroke={r === 36 ? "var(--line-strong)" : "var(--line)"}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {zero > 0 && zero < 1 && (
                <path
                  d={circle(zero * 36)}
                  fill="none"
                  stroke="var(--ink)"
                  strokeDasharray="2 3"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {labels.map((label, i) => {
                const point = axis(i, 36);
                return (
                  <line
                    key={label}
                    x1="50"
                    y1="50"
                    x2={point.x}
                    y2={point.y}
                    stroke="var(--line)"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
              {series.map((item, index) => {
                const points = labels.map((_, i) => {
                  const v = item.values[i];
                  return recorded(v)
                    ? axis(i, fraction(v, lower, upper) * 36)
                    : null;
                });
                const gap = points.includes(null);
                return (
                  <g key={item.label}>
                    <path
                      d={
                        gap
                          ? paths([...points, points[0] ?? null])
                          : `${paths(points)}Z`
                      }
                      fill={gap ? "none" : ink(index)}
                      fillOpacity=".12"
                      stroke={ink(index)}
                      strokeWidth="2"
                      strokeDasharray={dash(index)}
                      vectorEffect="non-scaling-stroke"
                    />
                    {points.map(
                      (point, i) =>
                        point && (
                          <Dot
                            {...point}
                            key={labels[i]}
                            index={index}
                            radius={1.35}
                          />
                        ),
                    )}
                  </g>
                );
              })}
            </svg>
            {labels.map((name, i) => {
              const { x, y } = axis(i, 44);
              return (
                <span key={name} style={{ left: percent(x), top: percent(y) }}>
                  {i + 1}
                </span>
              );
            })}
          </div>
          {!compact && (
            <div className="ui-chart-legend">
              {series.map((item, i) => (
                <span key={item.label}>
                  <SymbolKey index={i} />
                  {item.label}
                </span>
              ))}
            </div>
          )}
          <span>
            {amount(lower, formatValue)} – {amount(upper, formatValue)}
          </span>
        </div>
      )}
      {compact ? (
        <table className="ui-radar-values" aria-label={label}>
          <thead>
            <tr>
              <th scope="col">{category}</th>
              {series.map((item, i) => (
                <th key={item.label} scope="col">
                  <SymbolKey index={i} />
                  {item.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((name, i) => (
              <tr key={name}>
                <th scope="row">
                  {i + 1}. {name}
                </th>
                {series.map((item) => (
                  <td key={item.label}>
                    {amount(item.values[i], formatValue)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Table
          label={label}
          headers={[category, ...series.map((item) => item.label)]}
          numeric={series.map((_, i) => i + 1)}
          rows={labels.map((name, i) => ({
            key: name,
            cells: [
              draw ? `${i + 1}. ${name}` : name,
              ...series.map((item) => amount(item.values[i], formatValue)),
            ],
          }))}
        />
      )}
    </figure>
  );
}
