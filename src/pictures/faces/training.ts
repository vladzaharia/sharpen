// The two faces of training: a drill seen from above, drawn from the drill's own
// tracks, and one set of an exercise.
import type { Point, Scene, Track } from "../../training/motion";
import {
  area,
  type Club,
  escapeXml,
  f1,
  field,
  fill,
  HEIGHT,
  INK,
  paint,
  STUB_X,
  stub,
  TAN,
  ticket,
  WHITE,
  WIDTH,
  words,
} from "../draw";
import { sweater } from "./sweater";

export type Drill = Pick<Scene, "view" | "tracks" | "focus" | "cones"> & {
  /** The reader's number, on the sweater they skate as; 1 without one. */
  number?: string;
  /** What the stub says. */
  stub: { day: string; date: string; rink: string };
};
export type ExerciseSet = {
  name: string;
  /** How many, or how long. */
  big: string;
  word: string;
  set: number;
  sets: number;
};

const svg = (alt: string, drawn: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;
const NET = { goal: 11, middle: 42.5 };
/** Feet of the lengthwise rink where the painted lines run. */
const LINES = [
  { x: NET.goal, width: 0.5, color: "#c2454f" },
  { x: 75, width: 1, color: "#2f62a8" },
  { x: 100, width: 1, color: "#c2454f" },
  { x: 125, width: 1, color: "#2f62a8" },
  { x: 200 - NET.goal, width: 0.5, color: "#c2454f" },
];

const path = (track: Track | undefined): Point[] => {
  if (!track) return [];
  if (typeof track[0] === "number") return [track as Point];
  return (track as Exclude<Track, Point>)
    .map(([, x, y]): Point => [x, y])
    .filter(
      ([x, y], i, all) => !i || x !== all[i - 1]?.[0] || y !== all[i - 1]?.[1],
    );
};

export function drill(data: Drill, club: Club, alt: string) {
  const u = paint(club);
  // A stickhandling drill is a few feet of ice; seen closer than this, one
  // sweater would cover all of it.
  const [left, top, wide, tall] = data.view;
  const grow = Math.max(1, 24 / wide);
  const [w, h] = [wide * grow, tall * grow];
  const [vx, vy] = [left - (w - wide) / 2, top - (h - tall) / 2];
  // The puck has no sweater: where it is the thing to watch, A is the reader.
  const focus = data.focus === "p" ? "A" : data.focus;
  const room = { w: STUB_X - 70, h: HEIGHT - 120 };
  const k = Math.min(room.w / w, room.h / h);
  const at = ([x, y]: Point): Point => {
    const px = STUB_X / 2 + (x - vx - w / 2) * k;
    return [
      px,
      HEIGHT / 2 + (y - vy - h / 2) * k + STUB_X * TAN * 0.5 - px * TAN,
    ];
  };
  const spot = (point: Point) => at(point).map(f1).join(" ");
  const route = (points: Point[]) => `M${points.map(spot).join("L")}`;
  const lines = LINES.filter(({ x }) => x >= vx - 4 && x <= vx + w + 4)
    .map(
      ({ x, width, color }) =>
        `<path stroke="${color}" stroke-width="${f1(width * k)}" d="${route([
          [x, vy - 12],
          [x, vy + h + 12],
        ])}"/>`,
    )
    .join("");
  const goalie = path(data.tracks.G)[0];
  const net = goalie
    ? (() => {
        const line = goalie[0] < 100 ? NET.goal : 200 - NET.goal;
        const back = line + (line < 100 ? -4 : 4);
        return `<path fill="${WHITE}" stroke="#c2454f" stroke-width="5" stroke-linejoin="round" d="${route(
          [
            [line, NET.middle - 3],
            [back, NET.middle - 3],
            [back, NET.middle + 3],
            [line, NET.middle + 3],
          ],
        )}"/>`;
      })()
    : "";
  const cones = (data.cones ?? [])
    .map((cone) => {
      const [x, y] = at(cone);
      return `<path fill="#ff7a2f" stroke="${u.deep}" stroke-width="3" stroke-linejoin="round" d="M${f1(x - 15)} ${f1(y + 15)}L${f1(x)} ${f1(y - 21)}L${f1(x + 15)} ${f1(y + 15)}Z"/>`;
    })
    .join("");
  const theirs: Club = { name: "", short: "", primary: "#6b7780" };
  let wears = 0;
  const man = (point: Point, size: number, number: string, side: Club) => {
    const [x, y] = at(point);
    return sweater(
      `p${wears++}`,
      side,
      { number },
      x - size / 2,
      y - size / 2,
      size,
    );
  };
  const skated = path(data.tracks[focus]);
  const passed = path(data.tracks.p);
  const [start, end] = [skated[0], skated.at(-1)];
  const me = data.number || "1";
  // Everyone else wears a number of their own, never the reader's.
  let next = 1;
  const other = () => {
    do next++;
    while (String(next) === me);
    return String(next);
  };
  const others = Object.entries(data.tracks)
    .filter(([id]) => id !== "p" && id !== focus)
    .map(([id, track]) => {
      const where = path(track)[0];
      if (!where) return "";
      const rival = id.startsWith("-");
      return man(where, 76, other(), rival ? theirs : club);
    })
    .join("");
  const moves = skated.length > 1 && start && end;
  const rest = passed.at(-1);
  const body = `<path fill="#f1f6f9" d="M0 0H${STUB_X}V${HEIGHT}H0Z"/>${lines}${net}${cones}${
    passed.length > 1
      ? `<path fill="none" stroke="${u.deep}" stroke-width="5" stroke-dasharray="4 13" stroke-linecap="round" d="${route(passed)}"/>`
      : ""
  }${
    moves
      ? `<path fill="none" stroke="#1f5fae" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" d="${route(skated)}"/><g opacity=".3">${man(start, 68, me, club)}</g>`
      : ""
  }${others}${end ? man(end, 92, me, club) : ""}${
    rest
      ? `<ellipse cx="${f1(at(rest)[0] + 40)}" cy="${f1(at(rest)[1] + 34)}" rx="12" ry="8.5" fill="#0b0d0f" stroke="${WHITE}" stroke-width="2.5"/>`
      : ""
  }`;
  return svg(alt, ticket(body, stub(data.stub, u.deep, u.onDeep)));
}

export function exerciseSet(data: ExerciseSet, club: Club, alt: string) {
  const u = paint(club);
  const wide = data.big.length > 1;
  return svg(
    alt,
    ticket(
      field(u.field) +
        fill(data.big, 26, 276, 226, wide ? 290 : 190, u.ink) +
        words(data.word, wide ? 336 : 238, 262, 54, wide ? 192 : 290, u.ink, {
          wide: 90,
        }) +
        area(
          WHITE,
          [0, 312],
          [STUB_X, 312 - STUB_X * TAN],
          [STUB_X, HEIGHT],
          [0, HEIGHT],
        ) +
        words(data.name, 26, 382, 52, 496, INK, { wide: 92 }),
      stub(
        { day: "Set", date: String(data.set), rink: `of ${data.sets}` },
        u.deep,
        u.onDeep,
      ),
    ),
  );
}
