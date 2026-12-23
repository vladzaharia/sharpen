import { memo } from "react";
import type { Point } from "../../../../src/training/motion";
import type { Activity } from "../../../../src/training/practice";
import {
  at,
  layout,
  type Route,
  round,
  sizeOf,
  trace,
  validScene,
} from "./geometry";
import { Ice } from "./ice";
import { markerNumber, Skater, side, useJerseys } from "./jersey";

const accent = "#006c7a";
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
    const kit = useJerseys();
    if (!validScene(scene)) return null;
    const { decision, focus, cones, targetRing, guideLine } = scene;
    const numbered = className === "hp-route";
    const { box, actors, skaters, puck, facing, places } = layout(
      scene,
      numbered,
    );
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
    const puckColor = route ? "#162f3f" : accent;
    const sight = scene.sight?.find(
      ([start, end]) => decision >= start && decision <= end,
    );
    const guide =
      guideLine ??
      (sight && [
        [11, 42.5],
        [sight[2], sight[3]],
      ]);

    // A still is shown whole in any frame: a sweater on the edge has its full
    // size, and the ground runs on to fill what is left over.
    const edge = numbered ? 0 : unit * 24 * (scene.markerScale ?? 1);
    const over = numbered ? 0 : 3;

    return (
      <svg
        className={className}
        aria-hidden="true"
        display="block"
        width="100%"
        viewBox={`${box.x - edge} ${box.y - edge} ${width + 2 * edge} ${height + 2 * edge}`}
        preserveAspectRatio={`xMidYMid ${numbered ? "slice" : "meet"}`}
        overflow={numbered ? undefined : "visible"}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect
          x={box.x - over * width}
          y={box.y - over * height}
          width={(1 + 2 * over) * width}
          height={(1 + 2 * over) * height}
          fill="var(--ground)"
        />
        <Ice width={width} mini />
        {guide && (
          <polyline
            points={guide.join(" ")}
            stroke="#426177"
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
            >
              <Skater
                id={id}
                team={side(scene, id)}
                size={sizeOf(scene, id) * (numbered ? 1 : 1.15)}
                number={markerNumber(scene, id, kit)}
                offset={places.get(id)}
                facing={active && facing ? at(facing, decision)[0] : undefined}
              />
            </g>
          );
        })}
        {puck && (
          <circle
            transform={place(at(puck, decision), unit)}
            r={numbered ? 6 : 10}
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
