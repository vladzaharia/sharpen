import { type Point, percent } from "./chart-data.js";

export const ink = (index: number) =>
  [
    "var(--on, var(--accent))",
    "var(--ink)",
    "var(--dim, var(--muted))",
    "var(--ink)",
  ][index % 4];
export const dash = (index: number) =>
  [undefined, "7 4", "2 3", "9 3 2 3"][index % 4];

export function paint(id: string, index: number) {
  return index % 4 ? `url(#${id}-fill-${index % 4})` : ink(0);
}

// A solid, a diagonal hatch, dots and cross-hatching retain their meaning in monochrome.
export function Patterns({ id, count }: { id: string; count: number }) {
  return (
    <defs>
      {[1, 2, 3].slice(0, Math.max(0, count - 1)).map((index) => (
        <pattern
          key={index}
          id={`${id}-fill-${index}`}
          width="7"
          height="7"
          patternUnits="userSpaceOnUse"
        >
          <rect width="7" height="7" fill="var(--surface)" />
          {index === 2 ? (
            <circle cx="3.5" cy="3.5" r="2" fill={ink(index)} />
          ) : (
            <path
              d={
                index === 1
                  ? "M-1 1 1 -1M-1 8 8 -1M6 8 8 6"
                  : "M0 3.5H7M3.5 0V7"
              }
              stroke={ink(index)}
              strokeWidth="2"
            />
          )}
        </pattern>
      ))}
    </defs>
  );
}

export function Dot({
  x,
  y,
  index,
  radius = 4,
}: Point & { index: number; radius?: number }) {
  const pos = { x: percent(x), y: percent(y) };
  const stroke = {
    stroke: ink(index),
    strokeWidth: 2,
    vectorEffect: "non-scaling-stroke",
    fill: "var(--ground)",
  };
  if (index % 4 === 0)
    return <circle cx={pos.x} cy={pos.y} r={radius} {...stroke} />;
  return (
    <svg
      aria-hidden
      {...pos}
      width={1}
      height={1}
      overflow="visible"
      {...stroke}
    >
      <path
        d={
          index % 4 === 1
            ? "M-1 -1H1V1H-1Z"
            : index % 4 === 2
              ? "M0 -1.25 1 1H-1Z"
              : "M0 -1.3 1.3 0 0 1.3 -1.3 0Z"
        }
        transform={`scale(${radius})`}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function SymbolKey({
  index,
  pattern,
}: {
  index: number;
  pattern?: string;
}) {
  return (
    <svg className="ui-chart-key" width="18" height="18" aria-hidden>
      {pattern ? (
        <rect
          x="1"
          y="1"
          width="16"
          height="16"
          fill={paint(pattern, index)}
          stroke={ink(index)}
        />
      ) : (
        <Dot x={50} y={50} index={index} />
      )}
    </svg>
  );
}
