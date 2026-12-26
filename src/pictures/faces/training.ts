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
  measure,
  paint,
  STUB_X,
  stub,
  TAN,
  ticket,
  torn,
  WHITE,
  WIDTH,
  words,
} from "../draw";
import { sweater } from "./sweater";

export type Drill = Pick<Scene, "view" | "tracks" | "focus" | "cones"> & {
  /** The reader's number, on the sweater they skate as; 1 without one. */
  number?: string;
  /** When the second step begins, in percent of the way. */
  decision?: number;
  /** One word a step, written where the step begins; a single one stands where the way ends. */
  cues?: string[];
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
const RINK = { long: 200, wide: 85, corner: 28 };
const RED = "#c2454f";
const BLUE = "#2f62a8";
/** The faceoff circles, their dots 20 feet out from the goal line and 22 from the middle. */
const CIRCLES: Point[] = [31, 169].flatMap((x) =>
  [20.5, 64.5].map((y): Point => [x, y]),
);
const DOTS: Point[] = [80, 120].flatMap((x) =>
  [20.5, 64.5].map((y): Point => [x, y]),
);
/** The reader's sweater, everybody else's, and the one the reader starts from. */
const SIZE = { me: 128, other: 112, ghost: 96 };
const CUE = 38;
type Box = { x: number; y: number; w: number; h: number };
const around = ([x, y]: Point, w: number, h = w): Box => ({
  x: x - w / 2,
  y: y - h / 2,
  w,
  h,
});
/** How far somebody may step aside, in parts of their own size: nearest first. */
const STEPS_ASIDE: Point[] = [
  [0, 0],
  ...[0.1, 0.2, 0.3, 0.45, 0.6].flatMap((far) =>
    Array.from({ length: 16 }, (_, i): Point => {
      const turn = (Math.PI * i) / 8;
      return [Math.cos(turn) * far, Math.sin(turn) * far];
    }),
  ),
];
/** A way as small boxes, for what must not lie on it. */
const dotted = (way: Point[]): Box[] =>
  way.slice(1).flatMap((b, i) => {
    const a = way[i] as Point;
    return Array.from({ length: 9 }, (_, n) =>
      around(
        [a[0] + ((b[0] - a[0]) * n) / 8, a[1] + ((b[1] - a[1]) * n) / 8],
        16,
      ),
    );
  });
const shared = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

const path = (track: Track | undefined): Point[] => {
  if (!track) return [];
  if (typeof track[0] === "number") return [track as Point];
  return (track as Exclude<Track, Point>)
    .map(([, x, y]): Point => [x, y])
    .filter(
      ([x, y], i, all) => !i || x !== all[i - 1]?.[0] || y !== all[i - 1]?.[1],
    );
};
/** Where a track is at a moment, in percent of the way. */
const moment = (track: Track | undefined, t: number): Point | undefined => {
  if (!track) return;
  if (typeof track[0] === "number") return track as Point;
  const keys = track as Exclude<Track, Point>;
  const next = keys.findIndex(([at]) => at >= t);
  const to = keys[next < 0 ? keys.length - 1 : next];
  const from = keys[Math.max(0, (next < 0 ? keys.length : next) - 1)];
  if (!to || !from) return;
  const part =
    to[0] === from[0] ? 1 : Math.min(1, (t - from[0]) / (to[0] - from[0]));
  return [
    from[1] + (to[1] - from[1]) * part,
    from[2] + (to[2] - from[2]) * part,
  ];
};

/** Within this far of the picture's edge a line still shows; the renderer fails on lines much longer. */
const EDGE = 60;
type Side = { in: (p: Point) => boolean; cut: (a: Point, b: Point) => Point };
const sides = (width: number): Side[] =>
  (
    [
      [0, -EDGE, 1],
      [0, width + EDGE, -1],
      [1, -EDGE, 1],
      [1, HEIGHT + EDGE, -1],
    ] as const
  ).map(([axis, edge, way]) => ({
    in: (p) => (p[axis] - edge) * way >= 0,
    cut: (a, b) => {
      const t = (edge - a[axis]) / (b[axis] - a[axis]);
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    },
  }));
/** What shows of a closed shape. */
const inside = (points: Point[], width: number) =>
  sides(width).reduce(
    (left, side) =>
      left.flatMap((b, i) => {
        const a = left.at(i - 1) as Point;
        if (side.in(b)) return side.in(a) ? [b] : [side.cut(a, b), b];
        return side.in(a) ? [side.cut(a, b)] : [];
      }),
    points,
  );
/** Points along a part of a circle, in feet. */
const arc = (x: number, y: number, r: number, from = 0, to = 2): Point[] =>
  Array.from({ length: 33 }, (_, i) => {
    const turn = Math.PI * (from + ((to - from) * i) / 32);
    return [x + Math.cos(turn) * r, y + Math.sin(turn) * r];
  });
/** The rink's outline, so much wider than the ice. */
const outline = (more = 0): Point[] => {
  const { long, wide, corner: r } = RINK;
  return [
    ...arc(long - r, wide - r, r + more, 0, 0.5),
    ...arc(r, wide - r, r + more, 0.5, 1),
    ...arc(r, r, r + more, 1, 1.5),
    ...arc(long - r, r, r + more, 1.5, 2),
  ];
};

/** The part of the ice a drill uses, as large as it goes, with its way and its words. */
function ice(data: Drill, club: Club, way: string, width: number) {
  const u = paint(club);
  // The puck has no sweater: where it is the thing to watch, A is the reader.
  const focus = data.focus === "p" && data.tracks.A ? "A" : data.focus;
  const cones = data.cones ?? [];
  // Only where somebody stands, skates or passes; the rest of the sheet is left out.
  const used = [...Object.values(data.tracks).flatMap(path), ...cones];
  const goalie = path(data.tracks.G)[0];
  const near = used.find(
    ([x, y]) =>
      Math.min(x, RINK.long - x) < 38 && Math.abs(y - NET.middle) < 18,
  );
  const shot = goalie ?? near;
  const side = shot && shot[0] >= 100 ? RINK.long - NET.goal : NET.goal;
  const back = side + (side < 100 ? -4 : 4);
  if (shot) used.push([back, NET.middle - 3], [back, NET.middle + 3]);
  const xs = used.map(([x]) => x);
  const ys = used.map(([, y]) => y);
  // Less than this and one sweater would cover all of it.
  const w = Math.max(16, Math.max(...xs) - Math.min(...xs));
  const h = Math.max(9, Math.max(...ys) - Math.min(...ys));
  const [cx, cy] = [
    (Math.max(...xs) + Math.min(...xs)) / 2,
    (Math.max(...ys) + Math.min(...ys)) / 2,
  ];
  const k = Math.min((width - 150) / w, (HEIGHT - 170) / h);
  const middle = width / 2;
  // Behind the net the picture ends just past the boards, not in the dark beside the rink.
  const [left, right] = [0, RINK.long].map((x) => middle + (x - cx) * k);
  const aside =
    shot && side > 100
      ? Math.max(0, width - 44 - (right as number))
      : shot
        ? Math.min(0, 44 - (left as number))
        : 0;
  const at = ([x, y]: Point): Point => {
    const px = middle + aside + (x - cx) * k;
    return [px, HEIGHT / 2 + (y - cy) * k + (middle - px) * TAN];
  };
  const joined = (points: Point[]) =>
    `M${points.map((p) => p.map(f1).join(" ")).join("L")}`;
  const route = (points: Point[]) => joined(points.map(at));
  /** A closed shape on the ice, as much of it as shows. */
  const shape = (points: Point[], look: string) => {
    const seen = inside(points.map(at), width);
    return seen.length ? `<path ${look} d="${joined(seen)}Z"/>` : "";
  };
  const line = (x: number, wide: number, color: string, dash = "") => {
    const seen = inside([at([x, 0]), at([x, RINK.wide])], width);
    if (!seen.length) return "";
    const ys = seen.map(([, y]) => y);
    return `<path stroke="${color}" stroke-width="${f1(wide)}"${dash && ` stroke-dasharray="${dash}"`} d="${joined(
      [
        [at([x, 0])[0], Math.min(...ys)],
        [at([x, 0])[0], Math.max(...ys)],
      ],
    )}"/>`;
  };
  const drawn = (color: string, wide = 4) =>
    `fill="none" stroke="${color}" stroke-width="${wide}"`;
  const painted =
    shape(outline(), 'fill="#e4f2f9"') +
    CIRCLES.map(([x, y]) => shape(arc(x, y, 15), drawn("#e3a9af"))).join("") +
    [...CIRCLES, ...DOTS]
      .map(([x, y]) => shape(arc(x, y, Math.min(1.2, 9 / k)), 'fill="#d98a92"'))
      .join("") +
    shape(arc(100, NET.middle, 15), drawn("#9dbbdf")) +
    shape(
      arc(NET.goal, NET.middle, 6, -0.5, 0.5),
      `fill="#b9dff2" stroke="${RED}" stroke-width="4"`,
    ) +
    shape(
      arc(RINK.long - NET.goal, NET.middle, 6, 0.5, 1.5),
      `fill="#b9dff2" stroke="${RED}" stroke-width="4"`,
    );
  const lines =
    line(NET.goal, 6, RED) +
    line(RINK.long - NET.goal, 6, RED) +
    line(75, Math.max(18, k), BLUE) +
    line(125, Math.max(18, k), BLUE) +
    line(100, Math.max(14, k), RED, "26 12");
  const boards =
    shape(outline(7 / k), drawn(WHITE, 14)) +
    shape(outline(), drawn("#d9b13b"));
  const net = shot
    ? `<path fill="${WHITE}" stroke="${RED}" stroke-width="6" stroke-linejoin="round" d="${route(
        [
          [side, NET.middle - 3],
          [back, NET.middle - 2.4],
          [back, NET.middle + 2.4],
          [side, NET.middle + 3],
        ],
      )}"/>`
    : "";
  const markers = cones
    .map((cone) => {
      const [x, y] = at(cone);
      return `<path fill="#ff7a2f" stroke="${u.deep}" stroke-width="3" stroke-linejoin="round" d="M${f1(x - 17)} ${f1(y + 17)}L${f1(x)} ${f1(y - 24)}L${f1(x + 17)} ${f1(y + 17)}Z"/>`;
    })
    .join("");
  const theirs: Club = { name: "", short: "", primary: "#6b7780" };
  let wears = 0;
  const man = ([x, y]: Point, size: number, number: string, wear: Club) =>
    sweater(`p${wears++}`, wear, { number }, x - size / 2, y - size / 2, size);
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
  const steps = [0, data.decision ?? 50, 100];
  const from = start && at(start);
  const flat = skated.map(at);
  const passes = passed.map(at);
  const edge = (x: number, side: number) =>
    HEIGHT / 2 + (side - cy) * k + (middle - x) * TAN;
  const cone = cones.map((c) => around(at(c), 38, 46));
  const trail = dotted(flat);
  const elsewhere = Object.entries(data.tracks).filter(
    ([id]) => id !== "p" && id !== focus,
  );
  /** Everybody at one size, and what that costs: each as near to their place as they stand clear of the rest. */
  const stood = (scale: number) => {
    const size = {
      me: SIZE.me * scale,
      other: SIZE.other * scale,
      ghost: SIZE.ghost * scale,
    };
    const taken: Box[] = [];
    let total = (1 - scale) * 220;
    const place = (
      points: Point[],
      wide: number,
      far = 0.6,
      beside: Box[] = [],
    ) => {
      let best: { point: Point; cost: number; hides: number } | undefined;
      for (const [x, y] of points)
        for (const [dx, dy] of STEPS_ASIDE) {
          if (Math.hypot(dx, dy) > far) continue;
          const point: Point = [x + dx * wide, y + dy * wide];
          const box = around(point, wide * 0.88);
          const hides = [...taken, ...cone].reduce(
            (sum, other) => sum + shared(box, other),
            0,
          );
          const off =
            Math.max(0, 8 - box.x) +
            Math.max(0, box.x + box.w - width + 8) +
            Math.max(0, 8 - box.y, edge(point[0], 0) - box.y) +
            Math.max(
              0,
              box.y + box.h - Math.min(HEIGHT - 8, edge(point[0], RINK.wide)),
            );
          const cost =
            hides * 0.4 +
            beside.reduce((sum, other) => sum + shared(box, other), 0) * 0.03 +
            (dx || dy ? off * 12 : 0) +
            Math.hypot(dx, dy) * wide * 0.8;
          if (!best || cost < best.cost) best = { point, cost, hides };
        }
      return best;
    };
    const stop = end && place([at(end)], size.me, 0.32);
    const mine = stop?.point;
    if (stop && mine) {
      total += stop.cost;
      taken.push(around(mine, size.me * 0.88));
    }
    const far =
      mine && from ? Math.hypot(mine[0] - from[0], mine[1] - from[1]) : 0;
    const began =
      from && far > size.me * 0.7 ? place([from], size.ghost) : undefined;
    // Where the way begins beneath the reader, only the way says so.
    const ghost = began && began.hides < 200 ? began.point : undefined;
    if (ghost) taken.push(around(ghost, size.ghost * 0.88));
    if (began) total += Math.min(30, began.cost);
    const others = elsewhere.map(([, track]) => {
      const found = place(
        steps.flatMap((t) => {
          const spot = moment(track, t);
          return spot ? [at(spot)] : [];
        }),
        size.other,
        0.6,
        trail,
      );
      if (!found) return undefined;
      total += found.cost;
      taken.push(around(found.point, size.other * 0.88));
      return found.point;
    });
    return { size, mine, ghost, far, others, taken, total };
  };
  // As large as they can be without one lying on another.
  const stand = [1, 0.88, 0.78, 0.68]
    .map(stood)
    .reduce((a, b) => (b.total < a.total ? b : a));
  const { size: worn, mine, ghost, far, taken } = stand;
  const others = elsewhere
    .map(([id], i) => {
      const point = stand.others[i];
      return point
        ? man(point, worn.other, other(), id.startsWith("-") ? theirs : club)
        : "";
    })
    .join("");
  // The puck lies at the feet of whoever has it, never on a sweater.
  const rest = passes.at(-1);
  const holder = rest
    ? [
        ...(mine ? [{ point: mine, wide: worn.me }] : []),
        ...stand.others.flatMap((point) =>
          point ? [{ point, wide: worn.other }] : [],
        ),
      ].find(
        ({ point, wide }) =>
          shared(around(rest, 20), around(point, wide * 0.8)) > 0,
      )
    : undefined;
  const lies: Point | undefined = holder
    ? [
        holder.point[0] + holder.wide * 0.41,
        holder.point[1] + holder.wide * 0.41,
      ]
    : rest;
  // Who stepped aside takes the end of their way with them.
  const bent = flat.map(([x, y], i): Point => {
    const last = flat.length - 1;
    if (!mine || !last) return [x, y];
    const [ends, begins] = [(i / last) ** 2, (1 - i / last) ** 2];
    const [first, final] = [flat[0] as Point, flat[last] as Point];
    const start = ghost ?? first;
    return [
      x + (mine[0] - final[0]) * ends + (start[0] - first[0]) * begins,
      y + (mine[1] - final[1]) * ends + (start[1] - first[1]) * begins,
    ];
  });
  // The arrow ends at the sweater's edge, not beneath it.
  const tip = (() => {
    if (!mine) return;
    const reach = worn.me * 0.52;
    // A way that only brushes past the sweater turns towards it at the end.
    const aim = (way: Point[], turn: number, point: Point) => {
      const to = Math.atan2(mine[1] - point[1], mine[0] - point[0]);
      const past = Math.abs(
        Math.atan2(Math.sin(turn - to), Math.cos(turn - to)),
      );
      if (past < Math.PI / 4) return { way: [...way, point], turn, point };
      const nearer: Point = [
        point[0] + Math.cos(to) * 14,
        point[1] + Math.sin(to) * 14,
      ];
      return { way: [...way, point, nearer], turn: to, point: nearer };
    };
    for (let i = bent.length - 1; i > 0; i--) {
      const [a, b] = [bent[i - 1] as Point, bent[i] as Point];
      const long = Math.hypot(a[0] - mine[0], a[1] - mine[1]);
      if (long < reach) continue;
      let [low, high] = [0, 1];
      for (let n = 0; n < 12; n++) {
        const t = (low + high) / 2;
        const away = Math.hypot(
          a[0] + (b[0] - a[0]) * t - mine[0],
          a[1] + (b[1] - a[1]) * t - mine[1],
        );
        if (away > reach) low = t;
        else high = t;
      }
      const point: Point = [
        a[0] + (b[0] - a[0]) * low,
        a[1] + (b[1] - a[1]) * low,
      ];
      return aim(bent.slice(0, i), Math.atan2(b[1] - a[1], b[0] - a[0]), point);
    }
  })();
  // Who stands still and shoots has the shot for an arrow.
  const [leaves, lands] = passes.slice(-2);
  const shoots =
    !tip &&
    mine &&
    leaves &&
    lands &&
    Math.hypot(leaves[0] - mine[0], leaves[1] - mine[1]) < worn.me * 0.6 &&
    Math.hypot(lands[0] - mine[0], lands[1] - mine[1]) > worn.me;
  const flown = (() => {
    if (!shoots) return;
    const turn = Math.atan2(lands[1] - mine[1], lands[0] - mine[0]);
    const long = Math.hypot(lands[0] - mine[0], lands[1] - mine[1]);
    const on = (far: number): Point => [
      mine[0] + Math.cos(turn) * far,
      mine[1] + Math.sin(turn) * far,
    ];
    const point = on(long - 34);
    return { way: [on(worn.me * 0.5), point], turn, point };
  })();
  const main = tip ?? flown;
  const fed = flown ? passed.slice(0, -1) : passed;
  const arrow = main
    ? `<path fill="none" stroke="${way}" stroke-width="13" stroke-linecap="round" stroke-linejoin="round" d="M${main.way.map((p) => p.map(f1).join(" ")).join("L")}"/><path fill="${way}" stroke="${way}" stroke-width="6" stroke-linejoin="round" transform="translate(${main.point.map(f1).join(" ")}) rotate(${f1((main.turn * 180) / Math.PI)})" d="M14 0L-14 -20V20Z"/>`
    : "";
  // Each word beside its own step: the free place nearest to it.
  const lined = [NET.goal, 75, 100, 125, RINK.long - NET.goal].map(
    (x): Box => ({ x: at([x, 0])[0] - 12, y: 0, w: 24, h: HEIGHT }),
  );
  const soft = [...dotted([...(tip?.way ?? []), ...passes]), ...lined];
  if (shot)
    soft.push(around(at([(side + back) / 2, NET.middle]), 4 * k, 6 * k));
  const blocked = [
    ...taken.map(({ x, y, w, h }) => ({
      x: x - 4,
      y: y - 4,
      w: w + 8,
      h: h + 8,
    })),
    ...cone,
  ];
  if (lies) blocked.push(around(lies, 34, 26));
  // No word on the boards or beside the rink.
  const [ends, begins] = [RINK.long, 0].map(
    (x) => middle + aside + (x - cx) * k,
  );
  blocked.push(
    { x: (ends as number) - 16, y: 0, w: 2000, h: HEIGHT },
    { x: (begins as number) - 1984, y: 0, w: 2000, h: HEIGHT },
  );
  const cues = (data.cues ?? []).slice(0, 3);
  // One size for all of them, small enough for the longest.
  const size =
    CUE *
    Math.min(1, 250 / Math.max(1, ...cues.map((c) => measure(c, CUE, 92))));
  // On a straight way with room the words follow one another as the steps do.
  const walked = flat
    .slice(1)
    .reduce(
      (sum, b, i) =>
        sum +
        Math.hypot(b[0] - (flat[i] as Point)[0], b[1] - (flat[i] as Point)[1]),
      0,
    );
  const straight = ghost && walked < far * 1.3 && far > 200;
  const along: (number | undefined)[] = [];
  // The first and the last word have one place each; the middle one takes what is between.
  const said = (straight ? [0, 2, 1] : [0, 1, 2])
    .map((i) => {
      const cue = cues[i];
      if (!cue) return "";
      const where = moment(
        data.tracks[focus],
        (cues.length > 1 ? steps[i] : 100) as number,
      );
      if (!where) return "";
      const [x, y] = at(where);
      const long = measure(cue, size, 92);
      const tall = size + 10 + long * TAN;
      const [across, down] = [width - long - 54, HEIGHT - tall - 28];
      let best: { box: Box; cost: number; place: number } | undefined;
      for (let a = 0; a <= 32; a++)
        for (let b = 0; b <= 24; b++) {
          const box = {
            x: 18 + (across * a) / 32,
            y: 14 + (down * b) / 24,
            w: long,
            h: tall,
          };
          const hides =
            blocked.reduce((sum, other) => sum + shared(box, other), 0) +
            soft.reduce((sum, other) => sum + shared(box, other), 0) * 0.3;
          const [mx, my] = [box.x + long / 2, box.y + tall / 2];
          const off =
            Math.max(0, edge(mx, 0) + 8 - box.y) +
            Math.max(0, box.y + tall - edge(mx, RINK.wide) + 8);
          const place =
            straight && from && mine
              ? ((mx - from[0]) * (mine[0] - from[0]) +
                  (my - from[1]) * (mine[1] - from[1])) /
                far
              : 0;
          const turned =
            straight &&
            along.some(
              (other, n) =>
                other !== undefined &&
                (n < i ? place < other + 20 : place > other - 20),
            );
          const cost =
            hides * 0.6 +
            off * long * 0.1 +
            (turned ? 400 : 0) +
            Math.hypot(
              Math.max(0, box.x - x, x - box.x - long),
              Math.max(0, box.y - y, y - box.y - tall),
            ) *
              2.5 +
            Math.hypot(box.x + long / 2 - x, box.y + tall / 2 - y) * 0.4;
          if (!best || cost < best.cost) best = { box, cost, place };
        }
      if (!best) return "";
      const { box } = best;
      along[i] = best.place;
      // Two words side by side would read as one.
      blocked.push({
        x: box.x - 30,
        y: box.y - 4,
        w: box.w + 60,
        h: box.h + 8,
      });
      return words(
        cue,
        box.x,
        box.y + tall / 2 + size * 0.36 + (box.x + long / 2) * TAN,
        size,
        260,
        INK,
        { wide: 92, stroke: ["#e4f2f9", 9] },
      );
    })
    .join("");
  return `<path fill="${u.deep}" d="M0 0H${STUB_X}V${HEIGHT}H0Z"/>${painted}${lines}${boards}${net}${markers}${
    fed.length > 1
      ? `<path fill="none" stroke="${u.deep}" stroke-width="6" stroke-dasharray="4 14" stroke-linecap="round" d="${route(fed)}"/>`
      : ""
  }${arrow}${ghost ? `<g opacity=".32">${man(ghost, worn.ghost, me, club)}</g>` : ""}${others}${
    mine ? man(mine, worn.me, me, club) : ""
  }${
    lies
      ? `<ellipse cx="${f1(lies[0])}" cy="${f1(lies[1])}" rx="14" ry="10" fill="#0b0d0f" stroke="${WHITE}" stroke-width="3"/>`
      : ""
  }${said}`;
}

export const drill = (data: Drill, club: Club, alt: string) => {
  const u = paint(club);
  return svg(
    alt,
    ticket(
      ice(data, club, "#1f5fae", STUB_X),
      stub(data.stub, u.deep, u.onDeep),
    ),
  );
};

/** The play of a review, on the ticket of a game that is over. */
export const play = (data: Omit<Drill, "stub">, club: Club, alt: string) =>
  svg(
    alt,
    torn(
      ice(data as Drill, club, "#00a892", 520),
      `<path fill="#12e8ca" d="M${STUB_X} 0H${WIDTH}V${HEIGHT}H${STUB_X}Z"/>${words("H+", (STUB_X + WIDTH) / 2 + 2, 232, 56, 100, INK, { align: "middle", level: true })}`,
    ),
  );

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

export type DoneWorkout = {
  name: string;
  /** How long it took, or the sets that were done: "20", "minutes". */
  big: string;
  word: string;
  day: string;
  date: string;
  /** "On ice" for a skate; without it, off the ice. */
  where?: string;
};
/** A workout or a skate that was done: its ticket used, the stub off. */
export function doneWorkout(data: DoneWorkout, club: Club, alt: string) {
  const u = paint(club);
  const wide = data.big.length > 1;
  return svg(
    alt,
    torn(
      field(u.field) +
        fill(data.big, 26, 276, 226, wide ? 270 : 170, u.ink) +
        words(data.word, wide ? 316 : 218, 262, 54, wide ? 190 : 290, u.ink, {
          wide: 90,
        }) +
        area(
          WHITE,
          [0, 312],
          [STUB_X, 312 - STUB_X * TAN],
          [STUB_X, HEIGHT],
          [0, HEIGHT],
        ) +
        words(data.name, 26, 382, 52, 470, INK, { wide: 92 }),
      stub(
        { day: data.day, date: data.date, rink: data.where ?? "Off ice" },
        u.deep,
        u.onDeep,
      ),
    ),
  );
}
