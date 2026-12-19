import { memo, useMemo } from "react";
import type { Point, Scene } from "../../../../src/training/motion";
import { at, layout, type Route, round, trace } from "./geometry";
import { Ice } from "./ice";

type Box = ReturnType<typeof layout>["box"];
const skate = "#65d5ff";
const pass = "#f8fcff";
const transform = ([x, y]: Point, scale: number) =>
  `translate(${round(x)} ${round(y)}) scale(${scale})`;

const Surface = memo(function Surface({
  scene,
  box: { width, unit },
}: {
  scene: Scene;
  box: Box;
}) {
  const { bench, targetRing, guideLine } = scene;
  return (
    <>
      <Ice width={width} />
      {bench && (
        <g>
          <rect
            x={bench[0]}
            y={-8.7}
            width={bench[1] - bench[0]}
            height={8.7}
            rx={1.1}
            fill="#344a58"
            stroke="#a3bbc5"
            strokeWidth={unit}
          />
          <text
            x={(bench[0] + bench[1]) / 2}
            y={-3}
            fill="#f4fbff"
            fontSize={unit * 15}
          >
            Bench
          </text>
        </g>
      )}
      {guideLine && (
        <line
          x1={guideLine[0][0]}
          y1={guideLine[0][1]}
          x2={guideLine[1][0]}
          y2={guideLine[1][1]}
          stroke="#b6d1db"
          strokeWidth={unit * 1.8}
          strokeDasharray={`${unit * 4.5} ${unit * 5.2}`}
        />
      )}
      {targetRing && (
        <circle
          cx={targetRing[0]}
          cy={targetRing[1]}
          r={unit * 10.8}
          fill="none"
          stroke="#ffbf5e"
          strokeWidth={unit * 2.6}
        />
      )}
    </>
  );
});

// Point along the actual first leg, even for a loop or a return to the start.
// A held frame has no direction. Never infer one from the player's facing.
function direction(frames: Route, unit: number, reach: number) {
  let distance = 0;
  let [x, y] = at(frames, 0);
  for (const [, a, b] of frames) {
    const length = Math.hypot(a - x, b - y);
    if (distance + length >= reach * unit) {
      const part = (reach * unit - distance) / length;
      const tip: Point = [x + (a - x) * part, y + (b - y) * part];
      const degrees = (Math.atan2(b - y, a - x) * 180) / Math.PI;
      return `${transform(tip, unit)} rotate(${round(degrees)})`;
    }
    distance += length;
    x = a;
    y = b;
  }
}

function Trail({
  frames,
  from,
  to,
  width,
  color,
  dashed,
  guide,
}: {
  frames: Route;
  from: number;
  to: number;
  width: number;
  color: string;
  dashed?: boolean;
  guide?: number;
}) {
  const points = guide
    ? trace(frames, 0, 100, width)
    : trace(frames, from, to, width);
  if (!points) return null;
  const head =
    guide &&
    (direction(frames, guide, dashed ? 80 : 60) ??
      direction(frames, guide, 40));
  return (
    <g
      fill="none"
      strokeLinejoin="round"
      strokeLinecap="round"
      strokeDasharray={dashed ? `${width * 2.5} ${width * 2.6}` : undefined}
    >
      {dashed && guide && (
        <polyline points={points} stroke="#101e26" strokeWidth={width * 1.7} />
      )}
      <polyline points={points} stroke={color} strokeWidth={width} />
      {head && (
        <path
          d="M-14-9 3 0-14 9-10 0Z"
          transform={head}
          fill={color}
          stroke="#101e26"
          strokeWidth={1.5}
          strokeDasharray="none"
        />
      )}
    </g>
  );
}

const Skater = memo(function Skater({
  id,
  active,
  offset,
  facing,
}: {
  id: string;
  active: boolean;
  offset?: Point;
  facing?: number;
}) {
  const opponent = id.startsWith("-");
  const letter = id.replace(/^-/, "");
  const [x, y] = offset ?? [0, 0];
  return (
    <>
      {facing !== undefined && (
        <path
          d="M18-9 33 0 18 9 21 0Z"
          fill="#fff"
          stroke="#10212b"
          strokeWidth={1.6}
          transform={`rotate(${round(facing)})`}
        />
      )}
      {active && (
        <circle r={18} fill="#0d1f2c" stroke="#f7fcff" strokeWidth={2.5} />
      )}
      {opponent ? (
        <rect
          x={-13}
          y={-13}
          rx={5}
          width={26}
          height={26}
          fill="#dce8ed"
          stroke="#122533"
          strokeWidth={1.5}
        />
      ) : (
        <circle
          r={active ? 15.5 : 14.5}
          fill={active ? skate : "#235f7d"}
          stroke={active ? "#0b3546" : "#7fcbe7"}
          strokeWidth={1.5}
        />
      )}
      {offset && (
        <rect
          x={x - 12}
          y={y - 10}
          width={24}
          height={20}
          rx={5}
          fill="#081a24"
        />
      )}
      <text
        x={x}
        y={y + 6}
        fill={!offset && (active || opponent) ? "#081b25" : "#fff"}
        fontSize={letter.length > 1 ? 15 : 18}
      >
        {letter}
      </text>
    </>
  );
});

export function Rink({
  scene,
  time,
  path,
  calls,
}: {
  scene: Scene;
  time: number;
  path: boolean;
  calls: Scene["calls"];
}) {
  const { skaters, puck, places, facing, box } = useMemo(
    () => layout(scene),
    [scene],
  );
  const { x, y, width, height, unit } = box;
  const { focus, exit } = scene;

  return (
    <svg
      className="hone-rink"
      viewBox={`${x} ${y} ${width} ${height}`}
      role="img"
      aria-label={`${scene.title} · ${scene.role}`}
      fontWeight={700}
      textAnchor="middle"
    >
      <title>{scene.title}</title>
      <desc>{scene.beats.join(" ")}</desc>
      <Surface scene={scene} box={box} />
      {scene.sight?.map(
        ([from, to, cx, cy]) =>
          time >= from &&
          time <= to && (
            <line
              key={from}
              x1={11}
              y1={42.5}
              x2={cx}
              y2={cy}
              stroke="#a3d7e6"
              strokeWidth={unit * 1.8}
              strokeDasharray={`${unit * 4.5} ${unit * 5.2}`}
            />
          ),
      )}
      {skaters.map(({ id, frames }) => (
        <Trail
          key={id}
          guide={path && id === focus ? unit : undefined}
          frames={frames}
          from={Math.max(0, time - (id === focus ? 23 : 13))}
          to={time}
          color={
            id === focus ? skate : id.startsWith("-") ? "#839ba6" : "#4c93b5"
          }
          width={unit * (id === focus ? 4.2 : 2.2)}
        />
      ))}
      {puck && (
        <Trail
          frames={puck}
          guide={path ? unit : undefined}
          from={Math.max(0, time - (scene.puckTrail ?? 16))}
          to={time}
          color={pass}
          width={unit * 3.2}
          dashed
        />
      )}
      {scene.cones?.map((point) => (
        <path
          key={point.join(",")}
          transform={transform(point, unit)}
          d="M0-8-7 6H7Z"
          fill="#ffbf5e"
          stroke="#14202a"
          strokeWidth={1.2}
        />
      ))}
      {skaters.map(({ id, frames }) => {
        if (exit?.[0] === id && time > exit[1] + 2) return null;
        return (
          <g
            key={id}
            transform={transform(
              at(frames, time),
              unit * (scene.markerScale ?? 1),
            )}
          >
            <Skater
              id={id}
              active={focus === id}
              offset={places.get(id)}
              facing={focus === id && facing ? at(facing, time)[0] : undefined}
            />
          </g>
        );
      })}
      {puck && (
        <circle
          transform={transform(at(puck, time), unit)}
          r={focus === "p" ? 7.5 : 5.8}
          stroke="#fff"
          strokeWidth={2.4}
          fill="#040607"
        />
      )}
      {calls?.map(({ from, corner, text }) => {
        const length = 20 + text.length * 9;
        const left = corner.endsWith("left") ? 9 : 490 - length;
        const top = corner.startsWith("top") ? 10 : 263;
        return (
          <g
            key={`${from}-${corner}`}
            transform={transform([x + unit * left, y + unit * top], unit)}
          >
            <rect width={length} height={28} rx={6} fill="#ecf6fa" />
            <text x={length / 2} y={20} fontSize={17} fill="#101e26">
              {text}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
