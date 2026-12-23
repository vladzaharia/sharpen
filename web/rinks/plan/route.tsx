import type { CSSProperties } from "react";
import type { Drawing, Pin, Trace } from "../maps/model";

const startOf = (way: string) => {
  const [, x, y] = /^M\s*([\d.-]+)[ ,]([\d.-]+)/.exec(way) ?? [];
  return x && y ? { cx: x, cy: y } : null;
};

/** The way in: a line that is drawn once, and what is walked of it. */
export function Route({ trace, turn }: { trace: Trace; turn?: string }) {
  if (typeof trace !== "string")
    return (
      <g transform={turn}>
        <circle
          className="rinks-plan__stop"
          cx={trace[0]}
          cy={trace[1]}
          r="9"
        />
      </g>
    );
  const start = startOf(trace);
  return (
    <g transform={turn}>
      <g
        className="rinks-plan__trace"
        style={
          start
            ? ({
                "--x": `${start.cx}px`,
                "--y": `${start.cy}px`,
              } as CSSProperties)
            : undefined
        }
      >
        <path className="rinks-plan__case" d={trace} />
        <path className="rinks-plan__way" d={trace} />
      </g>
      <path className="rinks-plan__done" d={trace} pathLength="1" />
      {start && <circle className="rinks-plan__stop" {...start} r="8" />}
    </g>
  );
}

/** From a flag to the door it names. */
export function Leader({
  pin,
  ...marks
}: {
  pin: Pin;
  "data-on"?: string;
  "data-near"?: string;
  "data-dim"?: string;
  "data-kind"?: string;
}) {
  if (!pin.to) return null;
  const [x, y] = pin.to;
  const line = `M${x} ${y}L${pin.x} ${pin.y}`;
  return (
    <g className="rinks-plan__lead" {...marks}>
      <path className="rinks-plan__lead-case" d={line} />
      <path className="rinks-plan__lead-line" d={line} />
      <circle cx={x} cy={y} r="8" />
    </g>
  );
}

/** What lies between the picture and its flags. */
export function Over({
  drawing: { outline, streets },
  aerial,
  name,
}: {
  drawing: Drawing;
  aerial: boolean;
  name?: string;
}) {
  if (aerial && outline)
    return (
      <g transform={outline.at}>
        <path className="rinks-plan__roof-case" d={outline.d} />
        <path className="rinks-plan__roof" d={outline.d} />
      </g>
    );
  if (!streets) return null;
  const { center, scale } = streets;
  return (
    <>
      <g transform={`translate(${center.join(" ")}) scale(${scale})`}>
        <path
          className="rinks-plan__house"
          d={streets.outline}
          style={{ strokeWidth: 3 / scale }}
        />
      </g>
      {scale > 1.5 && (
        <text className="rinks-plan__own" x={center[0]} y={center[1]}>
          {name}
        </text>
      )}
      {streets.names.map(([x, y, angle, street]) => (
        <text
          key={`${x} ${y}`}
          className="rinks-plan__street"
          transform={`translate(${x} ${y}) rotate(${angle})`}
        >
          {street}
        </text>
      ))}
    </>
  );
}
