import { memo } from "react";
import type { Point } from "../../../../src/training/motion";
import type { Activity } from "../../../../src/training/practice";
import { at, layout, type Route, round, trace, validScene } from "./geometry";

const accent = "var(--hone-accent, var(--accent))";
const place = ([x, y]: Point, scale: number) =>
  `translate(${round(x)} ${round(y)}) scale(${scale})`;

// Keep direction visible on turns and stops without moving any marker.
function direction(route: Route, unit: number, markers: Point[]) {
  for (let t = 100; t > 0; t -= 4) {
    const [x, y] = at(route, t);
    const [a, b] = at(route, t - 1);
    if (
      (a === x && b === y) ||
      markers.some(([u, v]) => Math.hypot(u - x, v - y) < unit * 40) ||
      !route.some(
        ([time, u, v]) => time < t && Math.hypot(u - x, v - y) >= unit * 18,
      )
    )
      continue;
    const angle = (Math.atan2(y - b, x - a) * 180) / Math.PI;
    return `${place([x, y], unit)} rotate(${round(angle)})`;
  }
}

type Props = { x: Activity; className?: string };

export const DrillPreview = memo(
  function DrillPreview({ x, className }: Props) {
    const scene = x.pair.show;
    if (!validScene(scene)) return null;
    const { decision, focus, cones, targetRing, guideLine } = scene;
    const { box, actors, skaters, puck, facing } = layout(scene);
    const { width, height, unit } = box;
    const skater = skaters.find(({ id }) => id === focus)?.frames;
    const route = skater && trace(skater, 0, 100, unit);
    const pass = puck && trace(puck, 0, 100, unit);
    const markers = [
      ...actors.map(({ frames }) => at(frames, decision)),
      ...(cones ?? []),
    ];
    const skateArrow = route && direction(skater, unit, markers);
    const arrow = skateArrow || (pass && direction(puck, unit, markers));
    const puckColor = route ? "var(--ink)" : accent;
    const sight = scene.sight?.find(
      ([start, end]) => decision >= start && decision <= end,
    );
    const guide =
      guideLine ??
      (sight && [
        [11, 42.5],
        [sight[2], sight[3]],
      ]);

    return (
      <svg
        className={className}
        aria-hidden="true"
        display="block"
        width="100%"
        viewBox={`${box.x} ${box.y} ${width} ${height}`}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect
          x={box.x}
          y={box.y}
          width={width}
          height={height}
          fill="var(--ground)"
        />
        <rect
          width={200}
          height={85}
          rx={28}
          fill="var(--raised)"
          stroke="var(--muted)"
          strokeWidth={unit * 4}
        />
        <path
          d="M100 0V85M85 42.5a15 15 0 1 0 30 0a15 15 0 1 0-30 0"
          stroke="var(--ice-line)"
          strokeWidth={unit * 3}
        />
        <path
          d="M74.5 0V85M125.5 0V85"
          stroke="var(--ice-line)"
          strokeWidth={1}
        />
        {[false, true].map(
          (right) =>
            (right ? box.x + width > 154 : box.x < 46) && (
              <g
                key={String(right)}
                transform={right ? "translate(200 0) scale(-1 1)" : undefined}
                stroke="var(--ice-line)"
                strokeWidth={unit * 3}
              >
                <path d="M31 20.5h0M31 64.5h0" strokeWidth={2} />
                <path d="M11 5.75V79.25M16 20.5a15 15 0 1 0 30 0a15 15 0 1 0-30 0M16 64.5a15 15 0 1 0 30 0a15 15 0 1 0-30 0" />
                <path d="M11 36.5a6 6 0 0 1 0 12Z" fill="var(--steel)" />
                <path
                  d="M11 39.5H9Q7.5 39.5 7.5 41V44Q7.5 45.5 9 45.5H11Z"
                  fill="var(--ground)"
                  stroke="var(--muted)"
                  strokeWidth={unit * 4}
                />
              </g>
            ),
        )}
        {guide && (
          <polyline
            points={guide.join(" ")}
            stroke="var(--muted)"
            strokeWidth={unit * 3}
            strokeDasharray={`${unit * 7} ${unit * 10}`}
          />
        )}
        {targetRing && (
          <circle
            transform={place(targetRing, unit)}
            r={19}
            stroke="var(--warning-on-ice)"
            strokeWidth={4}
          />
        )}
        {pass && (
          <polyline
            points={pass}
            stroke={puckColor}
            strokeWidth={unit * (route ? 5.5 : 8)}
            strokeDasharray={`${unit * 12} ${unit * 15}`}
          />
        )}
        {route && (
          <polyline points={route} stroke={accent} strokeWidth={unit * 8} />
        )}
        {arrow && (
          <path
            d="M-17-12 0 0-17 12"
            transform={arrow}
            strokeWidth={8}
            stroke={skateArrow ? accent : puckColor}
          />
        )}
        {cones?.map((point) => (
          <path
            key={point.join()}
            transform={place(point, unit)}
            d="M0-14-13 10H13Z"
            fill="var(--warning-on-ice)"
            stroke="var(--raised)"
            strokeWidth={3}
          />
        ))}
        {skaters.map(({ id, frames }) => {
          const active = id === focus;
          return (
            <g
              key={id}
              transform={place(
                at(frames, decision),
                unit * (scene.markerScale ?? 1),
              )}
              fill={active ? accent : "var(--ink)"}
              stroke="var(--raised)"
              strokeWidth={4}
            >
              {id === "G" ? (
                <path d="M-18-16H18V16H-18ZM-18 0H18" />
              ) : id.startsWith("-") ? (
                <rect x={-14} y={-14} width={28} height={28} rx={4} />
              ) : (
                <circle r={active ? 20 : 16} />
              )}
              {active && facing && (
                <path
                  d="M-7-10 11 0-7 10Z"
                  fill="var(--raised)"
                  stroke="none"
                  transform={`rotate(${round(at(facing, decision)[0])})`}
                />
              )}
            </g>
          );
        })}
        {puck && (
          <circle
            transform={place(at(puck, decision), unit)}
            r={10}
            fill="#101214"
            stroke="#f3f7f8"
            strokeWidth={4}
          />
        )}
      </svg>
    );
  },
  (a, b) => a.x.pair.show === b.x.pair.show && a.className === b.className,
);
