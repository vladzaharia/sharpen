import { type CSSProperties, memo, useMemo } from "react";
import type { Point, Scene } from "../../../../src/training/motion";
import {
  at,
  layout,
  plate,
  type Route,
  round,
  sizeOf,
  trace,
} from "./geometry";
import { Ice } from "./ice";
import {
  markerNumber,
  readerOf,
  rinkCue,
  Skater,
  side,
  useJerseys,
} from "./jersey";
import { Landmarks } from "./landmarks";

const skate = "#006c7a";
const pass = "#142b3b";
/** The way of a mistake, on the ice in every theme. */
const wrongWay = "#c0152f";
const transform = ([x, y]: Point, scale: number) =>
  `translate(${round(x)} ${round(y)}) scale(${scale})`;

const Names = memo(Landmarks);
const Surface = memo(function Surface({
  scene,
  drawing,
}: {
  scene: Scene;
  drawing: ReturnType<typeof layout>;
}) {
  const { width, unit } = drawing.box;
  const { bench, targetRing, guideLine } = scene;
  return (
    <>
      <Ice width={width} />
      {guideLine && (
        <line
          x1={guideLine[0][0]}
          y1={guideLine[0][1]}
          x2={guideLine[1][0]}
          y2={guideLine[1][1]}
          stroke="#506778"
          strokeWidth={unit * 1.8}
          strokeDasharray={`${unit * 4.5} ${unit * 5.2}`}
        />
      )}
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
      {targetRing && (
        <circle
          cx={targetRing[0]}
          cy={targetRing[1]}
          r={unit * 10.8}
          fill="none"
          stroke="#be5908"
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
  broken,
  guide,
}: {
  frames: Route;
  from: number;
  to: number;
  width: number;
  color: string;
  dashed?: boolean;
  /** A way that is wrong, in short pieces. */
  broken?: boolean;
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
      strokeDasharray={
        dashed || broken ? `${width * 2.5} ${width * 2.6}` : undefined
      }
    >
      {dashed && guide && (
        <polyline points={points} stroke="#f5fbff" strokeWidth={width * 1.7} />
      )}
      <polyline points={points} stroke={color} strokeWidth={width} />
      {head && (
        <path
          d="M-14-9 3 0-14 9-10 0Z"
          transform={head}
          fill={color}
          stroke="#fff"
          strokeWidth={1.5}
          strokeDasharray="none"
        />
      )}
    </g>
  );
}

/** The middle of a way, by its length. One that never moves has none. */
function halfway(frames: Route): Point | undefined {
  const legs = frames.map(([, x, y], i) => {
    const [px, py] = i ? (frames[i - 1] as Route[number]).slice(1) : [x, y];
    return Math.hypot(x - (px ?? x), y - (py ?? y));
  });
  let left = legs.reduce((sum, leg) => sum + leg, 0) / 2;
  if (left < 4) return;
  for (const [i, leg] of legs.entries()) {
    const to = frames[i];
    const from = frames[i - 1];
    if (from && to && leg >= left) {
      const part = left / leg;
      return [
        from[1] + (to[1] - from[1]) * part,
        from[2] + (to[2] - from[2]) * part,
      ];
    }
    left -= leg;
  }
}

/** Crossed out: this is the way not to go. */
function Cross({ place, unit }: { place: Point; unit: number }) {
  return (
    <g transform={transform(place, unit)} strokeLinecap="round" fill="none">
      <path d="M-15-15 15 15M15-15-15 15" stroke="#fff" strokeWidth={15} />
      <path d="M-15-15 15 15M15-15-15 15" stroke={wrongWay} strokeWidth={8} />
    </g>
  );
}

export function Rink({
  scene,
  time,
  path,
  calls,
  wrong,
  near,
}: {
  scene: Scene;
  time: number;
  path: boolean;
  calls: boolean;
  /** Drawn as large as its marks allow, and as large as these plays. */
  near?: readonly Scene[];
  /** It shows the mistake. */
  wrong?: boolean;
}) {
  const drawing = useMemo(() => layout(scene, true, near), [scene, near]);
  const { skaters, puck, places, facing, box } = drawing;
  const { x, y, width, height, unit } = box;
  const { focus, exit } = scene;
  const kit = useJerseys();
  const you = readerOf(scene, kit);
  // What goes wrong is the learner's way, or the puck's where they stand.
  const astray = useMemo(() => {
    if (!wrong) return;
    const own = skaters.find(({ id }) => id === focus)?.frames;
    const place = own && halfway(own);
    if (place) return { id: focus, place };
    const other = puck && halfway(puck);
    return other && { id: "p", place: other };
  }, [wrong, skaters, puck, focus]);
  const jerseys = skaters.flatMap(({ id }) => {
    const number = markerNumber(scene, id, kit);
    if (!number) return [];
    return id === you
      ? `You wear number ${number}.`
      : `${id} wears number ${number}.`;
  });

  return (
    <svg
      className="hone-rink"
      viewBox={`${x} ${y} ${width} ${height}`}
      style={
        {
          // The ice that is left beside the picture, in its own widths.
          "--before": x / width,
          "--after": (200 - x) / width - 1,
        } as CSSProperties
      }
      role="img"
      aria-label={`${scene.title}, ${scene.role}`}
      fontWeight={700}
      textAnchor="middle"
    >
      <title>{scene.title}</title>
      <desc>
        {[
          ...jerseys,
          ...scene.beats.map((cue) => rinkCue(cue, scene, kit)),
        ].join(" ")}
      </desc>
      <Surface scene={scene} drawing={drawing} />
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
              stroke="#456580"
              strokeWidth={unit * 1.8}
              strokeDasharray={`${unit * 4.5} ${unit * 5.2}`}
            />
          ),
      )}
      {/* Over both dashed lines: a name's halo breaks them, so no word is crossed. */}
      <Names scene={scene} drawing={drawing} />
      {skaters.map(({ id, frames }) => (
        <Trail
          key={id}
          guide={path && id === focus ? unit : undefined}
          frames={frames}
          from={Math.max(0, time - (id === focus ? 23 : 13))}
          to={time}
          broken={astray?.id === id}
          color={
            astray?.id === id
              ? wrongWay
              : id === focus
                ? skate
                : id.startsWith("-")
                  ? "#839ba6"
                  : "#4c93b5"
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
          color={astray?.id === "p" ? wrongWay : pass}
          width={unit * 3.2}
          dashed
        />
      )}
      {astray && <Cross place={astray.place} unit={unit} />}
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
              team={side(scene, id, kit)}
              number={markerNumber(scene, id, kit)}
              size={sizeOf(scene, id)}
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
      {(calls ? drawing.calls : []).map((call) => {
        const { from, to, corner, place } = call;
        if (time < from || time > to) return null;
        const text = rinkCue(call.text, scene, kit);
        const at = plate(place, text);
        return (
          <g
            key={`${from}-${corner}`}
            transform={transform([x + unit * at.x, y + unit * at.y], unit)}
          >
            <rect width={at.width} height={at.height} rx={6} fill="#ecf6fa" />
            <text x={at.width / 2} y={20} fontSize={17} fill="#101e26">
              {text}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
