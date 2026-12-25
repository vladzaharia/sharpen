// What the view from above shows at one moment, worked out from the record
// alone: no element, no pixel. The page only paints it.
import type {
  SentHead,
  XY,
} from "../../../../../src/team/coaching/record/form";
import type {
  GameRecord,
  Known,
} from "../../../../../src/team/coaching/record/judge";
import { type Around, around, playing } from "./move";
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

/** Black or white, whichever reads on the shirt. */
export function inkOn(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) =>
    Number.parseInt(hex.slice(i, i + 2), 16),
  ) as [number, number, number];
  return 0.299 * r + 0.587 * g + 0.114 * b > 140 ? "#0b1013" : "#ffffff";
}

export type Skater = {
  id: number;
  /** Feet on the drawing: from the far boards down. */
  x: number;
  y: number;
  look: Look;
  known: Known;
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
export type Lane = { to: number; from: XY; end: XY; open: boolean };
export type Scene = {
  skaters: Skater[];
  /** Where each moved player was. */
  ghosts: { id: number; x: number; y: number; look: Look }[];
  /** Players known to be on the ice who are not drawn. */
  hidden: number;
  tags: Tag[];
  lanes: Lane[];
  /** The chosen player's last six seconds, in pieces where he was lost. */
  trail: XY[][];
};

export type SceneInput = Pick<
  ViewProps,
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
function heading(record: GameRecord, id: number, at: number) {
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
) {
  const pieces: XY[][] = [[]];
  for (let back = 30; back >= 0; back--) {
    const spot = record.show(id, now - back * 0.2);
    if (spot) pieces.at(-1)?.push(flip(head, [spot.x, spot.y]));
    else pieces.push([]);
  }
  return pieces.filter((piece) => piece.length > 1);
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
    const spot = record.show(id, now);
    if (!spot) continue;
    const seen = look(id, now);
    const to = put.get(id);
    const was: XY = [spot.x, spot.y];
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
      chosen: id === chosen,
      moved: !!to,
      ...(!to &&
        seen.kind !== "goalie" && { heading: heading(record, id, now) }),
    });
  }

  const tags: Tag[] = [];
  const lanes: Lane[] = [];
  const last = input.playing ? undefined : moved.at(-1);
  if (last && here.has(last.id)) {
    const from = flip(head, last.at);
    const found: Around = around(
      record,
      now,
      last.id,
      last.at,
      moved,
      look,
      head.rink.goals,
    );
    for (const one of found.near)
      tags.push({ id: one.id, text: String(one.feet), unit: "ft" });
    tags.push({ id: last.id, text: String(found.net), unit: "ft", net: true });
    for (const lane of found.lanes) {
      const mate = skaters.find((one) => one.id === lane.to);
      if (!mate) continue;
      lanes.push({
        to: lane.to,
        from,
        end: lane.block ? flip(head, lane.block) : [mate.x, mate.y],
        open: lane.open,
      });
    }
  } else if (!input.playing && !moved.length)
    for (const one of skaters) {
      // Speeds over time: only for those this reader may have figures of.
      if (!may(figures, one.id) || !playing(one.look.kind)) continue;
      const own = one.id === input.mine;
      if (input.ours && one.look.side !== input.ours && !own) continue;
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
    hidden: hidden(record, look, now, here),
    tags,
    lanes,
    trail: chosen === undefined ? [] : trail(record, head, chosen, now),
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
): Box {
  const [x, y] = at;
  const down = sweater / 2 + 2;
  const side = sweater / 2 + size.w / 2 + 2;
  const tries: XY[] = [
    [0, down + size.h / 2],
    [0, -down - size.h / 2],
    [side, 0],
    [-side, 0],
    [side, down],
    [-side, down],
    [side, -down],
    [-side, -down],
    [0, down + size.h * 1.6],
    [0, -down - size.h * 1.6],
  ];
  let best: Box | undefined;
  let worst = Number.POSITIVE_INFINITY;
  for (const [dx, dy] of tries) {
    const box = {
      x: Math.min(stage.w - size.w, Math.max(0, x + dx - size.w / 2)),
      y: Math.min(stage.h - size.h, Math.max(0, y + dy - size.h / 2)),
      ...size,
    };
    const cost = taken.reduce((sum, other) => sum + overlap(box, other), 0);
    if (cost < worst) [best, worst] = [box, cost];
    if (!cost) break;
  }
  return best as Box;
}
