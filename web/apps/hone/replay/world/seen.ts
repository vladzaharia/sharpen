// What the view from above shows at one moment, worked out from the record
// alone: no element, no pixel. The page only paints it.

import { ICE } from "../../../../../packages/ui/src/ice.js";
import type {
  SentHead,
  XY,
} from "../../../../../src/team/coaching/record/form";
import type {
  GameRecord,
  Known,
} from "../../../../../src/team/coaching/record/judge";
import { countsAs } from "../../../../../src/team/coaching/record/judge";
import { replayClock } from "../clock";
import { type Around, around, eligible, playing } from "./move";
import { type Cuts, placeAt, split } from "./place";
import type { Look, ViewProps } from "./view";

/** The shirt colors of a team, by their number. */
const fabric = [
  "",
  "#ffffff",
  "#17181a",
  "#9ba2ac",
  "#ed3741",
  "#ff851e",
  "#ffe243",
  "#259553",
  "#1db7b0",
  "#276cea",
  "#1f345c",
  "#9b6ad7",
  "#ff8bad",
  "#8d243b",
  "#80d9ff",
  "#d8a335",
  "#b8ed39",
];
export const cloth = (color: number | null) => fabric[color ?? 0] || "#9ba2ac";

/** The film's true color of the side that wears a code, where there is one. */
export const kitOf = (
  kits: Partial<Record<number, string>>,
  color: number | null,
) => (color ? kits[color] : undefined);

/** Black or white, whichever reads on the shirt. */
export function inkOn(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) =>
    Number.parseInt(hex.slice(i, i + 2), 16),
  ) as [number, number, number];
  return 0.299 * r + 0.587 * g + 0.114 * b > 140 ? "#0b1013" : "#ffffff";
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Of the same two inks, the one with the higher contrast on a film's true color. */
export function inkOnKit(hex: string) {
  const cloth = luminance(hex) + 0.05;
  return cloth / (luminance("#0b1013") + 0.05) > 1.05 / cloth
    ? "#0b1013"
    : "#ffffff";
}

/** A film's color too pale to be seen as a line on the ice. */
export const paleOnIce = (hex: string) =>
  (luminance(ICE.sheet) + 0.05) / (luminance(hex) + 0.05) < 2;

export type Skater = {
  id: number;
  /** Feet on the drawing: from the far boards down. */
  x: number;
  y: number;
  look: Look;
  known: Known;
  recorded?: XY;
  off?: number;
  chosen: boolean;
  moved: boolean;
  /** Degrees on the drawing, for someone on the way somewhere. */
  heading?: number;
};
export type Tag = {
  id: number;
  text: string;
  unit: string;
  /** Teal: the reader's own speed. */
  mine?: true;
  net?: true;
};
/** A stretch of a trail; `age` 1 is the oldest, 4 the newest. */
export type Trail = { age: 1 | 2 | 3 | 4; points: XY[] };
export type Lane = {
  to: number;
  from: XY;
  end: XY;
  open: boolean;
  inspected?: boolean;
  blocker?: number;
};
export type Scene = {
  skaters: Skater[];
  /** Where each moved player was. */
  ghosts: { id: number; x: number; y: number; look: Look }[];
  /** Players known to be on the ice who are not drawn. */
  hidden: number;
  tags: Tag[];
  lanes: Lane[];
  passer?: Skater;
  origin?: Skater;
  targets?: Around["lanes"];
  /** The chosen player's recent path, oldest first: none while anybody
   * is moved. */
  trail: Trail[];
};

export type SceneInput = Pick<
  ViewProps,
  | "review"
  | "passing"
  | "cuts"
  | "record"
  | "head"
  | "now"
  | "playing"
  | "chosen"
  | "look"
  | "figures"
  | "moved"
> & { ours?: "a" | "b" | null; mine?: number };

const flip = (head: SentHead, [x, y]: XY): XY => [x, head.rink.width - y];

/** Away from now, in seconds, both ways: is a missing player only lost? */
const lookAround = [1, 3, 6, 12, 25];

function hidden(
  record: GameRecord,
  look: SceneInput["look"],
  now: number,
  here: Set<number>,
) {
  const side = (way: 1 | -1) =>
    new Set(lookAround.flatMap((s) => record.present(now + way * s).ids));
  const later = side(1);
  return [...side(-1)].filter(
    (id) => !here.has(id) && later.has(id) && playing(look(id, now).kind),
  ).length;
}

/** Degrees he is going, from 4 feet a second up. */
function heading(record: GameRecord, id: number, at: number, cuts?: Cuts) {
  if (split(cuts, id, Math.round(at * 10) - 3, Math.round(at * 10) + 3)) return;
  const a = record.show(id, at - 0.3) ?? record.show(id, at);
  const b = record.show(id, at + 0.3) ?? record.show(id, at);
  if (!a || !b) return;
  const span =
    record.show(id, at - 0.3) && record.show(id, at + 0.3) ? 0.6 : 0.3;
  if (Math.hypot(b.x - a.x, b.y - a.y) / span < 4) return;
  return Math.round((Math.atan2(a.y - b.y, b.x - a.x) * 180) / Math.PI);
}

export function trail(
  record: GameRecord,
  head: SentHead,
  id: number,
  now: number,
  cuts?: Cuts,
  seconds = 6,
): Trail[] {
  const pieces: Trail[] = [];
  let open: Trail | undefined;
  const nowTick = now * 10;
  const steps = seconds * 10;
  let first = Math.ceil(nowTick - steps);
  for (const [path, from] of cuts ?? [])
    if (path === id && from <= Math.round(nowTick))
      first = Math.max(first, from);
  // Walk every actual sample. Leave a break even for a single missed tick,
  // and carry the final segment to the exact interpolated skates.
  for (let tick = first; tick <= Math.ceil(nowTick); tick++) {
    const spot = placeAt(record, id, Math.min(tick / 10, now), cuts);
    if (!spot) {
      open = undefined;
      continue;
    }
    const age = Math.min(
      4,
      1 + Math.floor((steps - nowTick + tick) / (steps / 4)),
    ) as Trail["age"];
    const point = flip(head, spot.at);
    if (open?.age === age) open.points.push(point);
    else {
      // An older stretch ends where the next one starts.
      open?.points.push(point);
      open = { age, points: [point] };
      pieces.push(open);
    }
  }
  return pieces.filter((piece) => piece.points.length > 1);
}

const may = (figures: SceneInput["figures"], id: number) =>
  figures === "all" || figures.includes(id);

export function scene(input: SceneInput): Scene {
  const { record, head, now, look, moved, chosen, figures } = input;
  const put = new Map(moved.map((one) => [one.id, one.at]));
  const skaters: Skater[] = [];
  const ghosts: Scene["ghosts"] = [];
  const here = new Set(record.present(now).ids);
  for (const id of here) {
    const spot = placeAt(record, id, now, input.cuts);
    if (!spot) continue;
    const seen = look(id, now);
    const to = put.get(id);
    const was = spot.at;
    const [x, y] = flip(head, to ?? was);
    if (to && Math.hypot(to[0] - was[0], to[1] - was[1]) > 1.5) {
      const [gx, gy] = flip(head, was);
      ghosts.push({ id, x: gx, y: gy, look: seen });
    }
    skaters.push({
      id,
      x,
      y,
      look: seen,
      known: spot.as,
      recorded: was,
      off: spot.off,
      chosen: id === chosen,
      moved: !!to,
      ...(seen.kind !== "goalie" && {
        heading: heading(record, id, now, input.cuts),
      }),
    });
  }

  const tags: Tag[] = [];
  const lanes: Lane[] = [];
  const { passing } = input;
  const pause = !input.playing && !input.review;
  const person = (id?: number) => skaters.find((one) => one.id === id);
  const last = person(passing?.origin ?? moved.at(-1)?.id);
  const picked = passing && person(chosen);
  const passer = pause
    ? [person(passing?.pin), picked, last].find(
        (one): one is Skater => !!one && eligible(one),
      )
    : undefined;
  const origin = pause ? (last ?? picked) : undefined;
  const goals = head.rink.goals.map((at) => flip(head, at));
  const measured =
    origin &&
    origin.known !== "hollow" &&
    playing(countsAs(origin.look.kind, origin.look.kindSure))
      ? around(skaters, origin, goals)
      : undefined;
  if (origin && measured) {
    for (const one of measured.near)
      tags.push({ id: one.id, text: String(one.feet), unit: "ft" });
    tags.push({
      id: origin.id,
      text: String(measured.net),
      unit: "ft",
      net: true,
    });
  }
  const targets = passer
    ? (passer === origin ? measured : around(skaters, passer, goals))?.lanes
    : undefined;
  if (passer && targets) {
    const from: XY = [passer.x, passer.y];
    for (const lane of targets) {
      const mate = person(lane.to);
      if (!mate || lane.open === null) continue;
      lanes.push({
        to: lane.to,
        from,
        end: lane.block ?? [mate.x, mate.y],
        open: lane.open,
        inspected: lane.to === passing?.receiver,
        blocker: lane.blocker,
      });
    }
  }
  if (pause && !moved.length)
    for (const one of skaters) {
      // Speeds over time: only for those this reader may have figures of.
      const kind = countsAs(one.look.kind, one.look.kindSure);
      if (!may(figures, one.id) || !playing(kind)) continue;
      // A speed is a measurement: none for somebody who is not there.
      if (one.known !== "seen") continue;
      const own = one.id === input.mine;
      // Never an opponent's, and nobody's while our side is not known.
      if (!input.ours || one.look.side !== input.ours) continue;
      const speed = record.movement(one.id, now)?.speed;
      if (speed === undefined) continue;
      tags.push({
        id: one.id,
        text: String(Math.round(speed * 0.681818)),
        unit: "mph",
        ...((own || (input.mine === undefined && one.chosen)) && {
          mine: true as const,
        }),
      });
    }

  return {
    skaters,
    ghosts,
    origin,
    passer,
    targets,
    hidden: hidden(record, look, now, here),
    tags,
    lanes,
    trail:
      input.review || chosen === undefined || moved.length
        ? []
        : trail(record, head, chosen, now, input.cuts, passing ? 4 : 6),
  };
}

export type Box = { x: number; y: number; w: number; h: number };
const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** A place for a tag by its player: on the stage, over nobody and over no
 * other tag; the least crowded one if there is none. */
export function place(
  at: XY,
  size: { w: number; h: number },
  sweater: number,
  stage: { w: number; h: number },
  taken: Box[],
): Box;
export function place(
  at: XY,
  size: { w: number; h: number },
  sweater: number,
  stage: { w: number; h: number },
  taken: Box[],
  hard: Box[],
): Box | undefined;
export function place(
  at: XY,
  size: { w: number; h: number },
  sweater: number,
  stage: { w: number; h: number },
  taken: Box[],
  hard: Box[] = [],
): Box | undefined {
  const [x, y] = at;
  // Beside him first, then under and over, then a step further out.
  const tries: XY[] = [1, 1.7, 2.5, 3.4].flatMap((far): XY[] => {
    const side = (sweater / 2 + 2) * far + size.w / 2;
    const down = (sweater / 2 + 2) * far + size.h / 2;
    return [
      [side, 0],
      [-side, 0],
      [0, down],
      [0, -down],
      [side, down],
      [-side, down],
      [side, -down],
      [-side, -down],
    ];
  });
  let best: Box | undefined;
  let worst = Number.POSITIVE_INFINITY;
  for (const [dx, dy] of tries) {
    const box = {
      x: Math.min(stage.w - size.w, Math.max(0, x + dx - size.w / 2)),
      y: Math.min(stage.h - size.h, Math.max(0, y + dy - size.h / 2)),
      ...size,
    };
    if (hard.some((other) => overlap(box, other) > 0)) continue;
    const cost = taken.reduce((sum, other) => sum + overlap(box, other), 0);
    if (cost < worst) [best, worst] = [box, cost];
    if (!cost) break;
  }
  return best;
}

/** Below this a number is drawn faint and said to be unsure. */
export const sureEnough = 95;

/** A player in words: whose he is, and his number as sure as it was read. */
export function who(one: Skater, ours?: "a" | "b" | null) {
  const { kind, side, number, sure } = one.look;
  if (kind === "official") return "Official";
  const name = number === null ? "Player" : String(number);
  const whose = !side
    ? ""
    : ours
      ? side === ours
        ? ", ours"
        : ", theirs"
      : `, side ${side === "a" ? 1 : 2}`;
  const doubt = number !== null && sure < sureEnough ? ", number not sure" : "";
  return `${name}${whose}${doubt}`;
}

/** What the sign of the net on a distance means. */
export const toNet = "Distance to the net";

/** What the last move changed, said once for a screen reader. */
export function said(found: Scene, ours?: "a" | "b" | null, last?: Skater) {
  if (!last) return "";
  const name = (id: number) =>
    who(found.skaters.find((one) => one.id === id) ?? last, ours);
  return [
    ...found.tags
      .filter((tag) => tag.unit === "ft")
      .map((tag) =>
        tag.net
          ? `${toNet}: ${tag.text} ft.`
          : `${name(tag.id)}: ${tag.text} ft away.`,
      ),
    ...found.lanes.map(
      (lane) => `Line to ${name(lane.to)}: ${lane.open ? "open" : "closed"}.`,
    ),
  ].join(" ");
}

/** The next moment with somebody, looked for ninety seconds ahead. */
export function nextSeen(record: GameRecord, now: number) {
  for (let t = 1; t <= 180; t++)
    if (record.present(now + t / 2).ids.length) return now + t / 2;
}

/** The line for the switch row: what an empty rink or an outline means. */
export function note(found: Scene, until?: number) {
  if (!found.skaters.length)
    return until === undefined
      ? undefined
      : `Only film until ${replayClock(until)}`;
  if (found.skaters.some((one) => one.known === "hollow"))
    return "Outline: not seen";
}

/** A part of the rink to show: its middle and how much it holds, in feet. */
export type Part = { x: number; y: number; w: number; h: number };

/** Feet of ice left around the outermost skater. */
const air = 8;

/** Whom both views follow: the skaters. A goalie or an official does not
 * widen the picture; with no skater drawn it is whoever there is. */
export function followed(skaters: Skater[]): Skater[] {
  const some = skaters.filter(
    (one) => one.look.kind !== "goalie" && one.look.kind !== "official",
  );
  return some.length ? some : skaters;
}

/** The part that holds them. */
export function playPart(skaters: Skater[]): Part | undefined {
  const among = followed(skaters);
  if (!among.length) return;
  const xs = among.map((one) => one.x);
  const ys = among.map((one) => one.y);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  return {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    w: right - left + 2 * air,
    h: bottom - top + 2 * air,
  };
}

/** `part` widened until every one of the places is inside it, with air. */
export function widen(part: Part, places: readonly XY[]): Part {
  const xs = places.flatMap(([x]) => [x - air, x + air]);
  const ys = places.flatMap(([, y]) => [y - air, y + air]);
  const left = Math.min(part.x - part.w / 2, ...xs);
  const right = Math.max(part.x + part.w / 2, ...xs);
  const top = Math.min(part.y - part.h / 2, ...ys);
  const bottom = Math.max(part.y + part.h / 2, ...ys);
  return {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    w: right - left,
    h: bottom - top,
  };
}

/** A view's middle along one way, as near `want` as it can be while both
 * `held` places stay in the `view` feet seen, `before` and `after` feet clear
 * of its two edges. Between them when they are too far apart for that. */
export function lean(
  want: number,
  held: readonly [number, number],
  view: number,
  before: number,
  after: number,
): number {
  const low = Math.max(...held) + after - view / 2;
  const high = Math.min(...held) - before + view / 2;
  return low > high
    ? (held[0] + held[1]) / 2
    : Math.min(high, Math.max(low, want));
}

/** `from` on its way to `to`, `seconds` of film later: it eases, never jumps. */
export function ease(from: Part, to: Part, seconds: number): Part {
  const by = 1 - Math.exp(-seconds);
  const between = (a: number, b: number) => a + (b - a) * by;
  return {
    x: between(from.x, to.x),
    y: between(from.y, to.y),
    w: between(from.w, to.w),
    h: between(from.h, to.h),
  };
}

/** How far apart two sweaters stand when both numbers can be read, in sweater
 * widths: across and down. */
const across = 0.68;
const down = 0.66;

/** Where each sweater is drawn: pushed off the others until the numbers can be
 * read. A moved one stays where it was put. `size`: a sweater's width in feet. */
export function apart(skaters: Skater[], size: number): Map<number, XY> {
  const all = [...skaters]
    .sort((a, b) => a.id - b.id)
    .map((one) => ({ id: one.id, x: one.x, y: one.y, held: one.moved }));
  const [a, b] = [across * size, down * size];
  for (let pass = 0; pass < 12; pass++) {
    let pushed = false;
    for (const [i, one] of all.entries())
      for (const other of all.slice(i + 1)) {
        if (one.held && other.held) continue;
        const [u, v] = [(other.x - one.x) / a, (other.y - one.y) / b];
        const far = Math.hypot(u, v);
        if (far >= 0.999) continue;
        pushed = true;
        // On one spot: side by side.
        const [ux, uy] = far > 1e-6 ? [u / far, v / far] : [1, 0];
        const [dx, dy] = [ux * a * (1 - far), uy * b * (1 - far)];
        const share = one.held ? 0 : other.held ? 1 : 0.5;
        one.x -= dx * share;
        one.y -= dy * share;
        other.x += dx * (1 - share);
        other.y += dy * (1 - share);
      }
    if (!pushed) break;
  }
  return new Map(all.map((one) => [one.id, [one.x, one.y]]));
}
