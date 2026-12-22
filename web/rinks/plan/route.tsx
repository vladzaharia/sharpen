import { useId } from "react";
import type { Drawing, Pin, Trace } from "../maps/model";

const startOf = (way: string) => {
  const [, x, y] = /^M\s*([\d.-]+)[ ,]([\d.-]+)/.exec(way) ?? [];
  return x && y ? { cx: x, cy: y } : null;
};

/** The way in: a line that is drawn once, and what is walked of it. */
export function Route({ trace, turn }: { trace: Trace; turn?: string }) {
  const id = useId();
  if (typeof trace !== "string")
    return (
      <g transform={turn}>
        <circle className="rp-stop" cx={trace[0]} cy={trace[1]} r="9" />
      </g>
    );
  const start = startOf(trace);
  return (
    <>
      <defs>
        <mask
          id={id}
          maskUnits="userSpaceOnUse"
          x="-200"
          y="-200"
          width="1400"
          height="1400"
        >
          <path className="rp-draw" d={trace} pathLength="1" />
        </mask>
      </defs>
      <g transform={turn}>
        <g mask={`url(#${id})`}>
          <path className="rp-case" d={trace} />
          <path className="rp-way" d={trace} />
        </g>
        <path className="rp-done" d={trace} pathLength="1" />
        {start && <circle className="rp-stop" {...start} r="8" />}
      </g>
    </>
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
}) {
  if (!pin.to) return null;
  const [x, y] = pin.to;
  const line = `M${x} ${y}L${pin.x} ${pin.y}`;
  return (
    <g className="rp-lead" {...marks}>
      <path className="rp-lead__case" d={line} />
      <path className="rp-lead__line" d={line} />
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
        <path className="rp-roof__case" d={outline.d} />
        <path className="rp-roof" d={outline.d} />
      </g>
    );
  if (!streets) return null;
  const { center, scale } = streets;
  return (
    <>
      <g transform={`translate(${center.join(" ")}) scale(${scale})`}>
        <path
          className="rp-house"
          d={streets.outline}
          style={{ strokeWidth: 3 / scale }}
        />
      </g>
      {scale > 1.5 && (
        <text className="rp-own" x={center[0]} y={center[1]}>
          {name}
        </text>
      )}
      {streets.names.map(([x, y, angle, street]) => (
        <text
          key={`${x} ${y}`}
          className="rp-street"
          transform={`translate(${x} ${y}) rotate(${angle})`}
        >
          {street}
        </text>
      ))}
    </>
  );
}
