// What the ice says while the film stands still: how far a skater is from me, from
// the nearest opponent and from the net, and the way everybody came. Worked in feet
// from the record alone: no element, no pixel but the seats of the numbers.
import type { SentHead, XY } from "../../../../src/team/coaching/record/form";
import {
  countsAs,
  type GameRecord,
} from "../../../../src/team/coaching/record/judge";
import {
  band,
  between,
  type Fine,
  type Layers,
  type Piece,
  pieces,
  RING,
  ring,
  type Spot,
  short,
} from "./trails";
import { pieceOf, playing } from "./world/move";
import { type Cuts, placeAt } from "./world/place";
import { netOf } from "./world/reached";
import { type Box, cloth } from "./world/seen";
import type { Look } from "./world/view";
import { clear, type Line, type Safe, whole } from "./world/visible";

/** Somebody of the two teams who can be pressed. */
export type Stander = {
  /** The path of this reading: another reading may call them something else. */
  id: number;
  at: XY;
  /** Seen there, and not only worked out. */
  firm: boolean;
  who: "me" | "ours" | "theirs";
  side: "a" | "b";
  goalie: boolean;
  /** Never the other team's. */
  number: number | null;
  /** The piece of the path: after a cut it is somebody else. */
  piece: number;
  /** What the record calls one of ours through a new reading. */
  key?: string;
  color: string;
};

/** Everybody in play at one moment. Nobody, where our own side is not known. */
export function standers({
  record,
  look,
  layers,
  now,
  ours,
  mine,
  cuts,
}: {
  record: GameRecord;
  look(id: number, at: number): Look;
  layers: Pick<Layers, "on"> & {
    pathAt(key: string, at: number): number | undefined;
  };
  now: number;
  ours?: "a" | "b" | null;
  mine?: number;
  cuts?: Cuts;
}): Stander[] {
  if (!ours) return [];
  const known = new Map(
    layers.on(now).flatMap((one) => {
      const path = layers.pathAt(one.key, now);
      return path === undefined ? [] : [[path, one] as const];
    }),
  );
  return record.present(now).ids.flatMap((id): Stander[] => {
    const spot = placeAt(record, id, now, cuts);
    const worn = look(id, now);
    const kind = countsAs(worn.kind, worn.kindSure);
    if (!spot || !worn.side || !playing(kind)) return [];
    const theirs = worn.side !== ours;
    const one = theirs ? undefined : known.get(id);
    return [
      {
        id,
        at: spot.at,
        firm: spot.as === "seen",
        who: theirs ? "theirs" : id === mine || one?.mine ? "me" : "ours",
        side: worn.side,
        goalie: kind === "goalie",
        number: theirs ? null : (one?.number ?? worn.number),
        piece: pieceOf(cuts, id, now),
        key: one?.key,
        color: worn.kit ?? cloth(worn.color),
      },
    ];
  });
}

/** Who was pressed. One of ours is kept by the record's own key. A path, or a key
 * without a number, says who it is within one reading and up to a cut only. */
export type Held = Pick<Stander, "id" | "piece" | "key"> & { reading: unknown };

export const holdOn = (
  { id, piece, key, number }: Stander,
  reading: unknown,
): Held => ({ reading, id, piece, ...(number !== null && key && { key }) });

/** The same one now, or nobody. */
export const heldIn = (
  all: Stander[],
  held: Held | undefined,
  reading: unknown,
): Stander | undefined =>
  held &&
  all.find((one) =>
    held.key !== undefined
      ? one.key === held.key
      : held.reading === reading &&
        one.id === held.id &&
        one.piece === held.piece,
  );

export type Distance = {
  to: "me" | "opponent" | "net";
  /** Whom it goes to; the net is nobody. */
  id?: number;
  feet: number;
  from: XY;
  end: XY;
};

const far = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** To me, to the nearest skater of the other team, and to the nearer net. Between
 * two places nobody saw there is no number, and nothing stands in for it. */
export function distances(
  all: Stander[],
  one: Stander,
  goals: SentHead["rink"]["goals"],
): Distance[] {
  const line = (to: "me" | "opponent", other?: Stander): Distance[] =>
    other && (one.firm || other.firm)
      ? [
          {
            to,
            id: other.id,
            feet: Math.round(far(one.at, other.at)),
            from: one.at,
            end: other.at,
          },
        ]
      : [];
  const me = one.who === "me" ? undefined : all.find((o) => o.who === "me");
  const [near] = all
    .filter((o) => o.side !== one.side && !o.goalie)
    .sort((a, b) => far(one.at, a.at) - far(one.at, b.at));
  const net = one.goalie ? undefined : netOf(goals as XY[], one.at);
  return [
    ...line("me", me),
    // I am the nearest: one line says both.
    ...(near === me ? [] : line("opponent", near)),
    ...(net
      ? [
          {
            to: "net" as const,
            feet: Math.round(far(one.at, net)),
            from: one.at,
            end: net,
          },
        ]
      : []),
  ];
}

/** The one of ours by number and name, the other team by neither. */
export function called(
  { who, number, goalie }: Stander,
  name?: string,
): string {
  const role = goalie ? "Goalie" : "Skater";
  if (who === "theirs") return `${role} of the other team`;
  if (who === "me") return number === null ? "You" : `${number}, you`;
  if (number === null) return `${role} of your team`;
  return name ? `${number}, ${name}` : `${number}`;
}

/** The numbers, as they are read out once. */
export const spoken = (one: Stander, lines: Distance[], name?: string) =>
  [
    called(one, name),
    lines
      .map(
        ({ to, feet }) =>
          `${feet} ft to ${
            to === "me"
              ? "you"
              : to === "net"
                ? "the net"
                : one.who === "theirs"
                  ? "the nearest of your team"
                  : "the nearest opponent"
          }`,
      )
      .join(", "),
  ]
    .filter(Boolean)
    .join(": ");

/** The part of a line between the two rings, however near they are. */
export function trimmed(from: XY, end: XY, start: number, stop: number) {
  const long = far(from, end);
  if (!long) return;
  // A foot and a half stays, so that there is always a line under the number.
  const k = Math.min(1, Math.max(0, long - 1.5) / (start + stop || 1));
  const at = (feet: number): XY => [
    from[0] + ((end[0] - from[0]) * feet) / long,
    from[1] + ((end[1] - from[1]) * feet) / long,
  ];
  return [at(start * k), at(long - stop * k)] as const;
}

/** A tape on the ice from one to the other. */
export function tape(
  { to, from, end }: Distance,
  fine: Fine,
  trim = RING,
): Piece[] {
  const ends = trimmed(from, end, trim, to === "net" ? 0 : trim);
  if (!ends) return [];
  const [a, b] = ends;
  // In short steps: far away the same foot is a smaller piece of the picture.
  const steps = Math.max(1, Math.ceil(far(a, b) / 2));
  const line = Array.from({ length: steps + 1 }, (_, i): Spot => {
    const k = i / steps;
    return {
      x: a[0] + (b[0] - a[0]) * k,
      y: a[1] + (b[1] - a[1]) * k,
      v: 0,
      q: k,
    };
  });
  return band(
    line,
    () => ({ feet: 0.2, pixels: 1.5 }),
    { feet: 0.16, pixels: 1.2 },
    fine,
    to === "me" ? "me" : "tape",
    "me-edge",
    1,
  );
}

/** The mark at the feet of somebody who can be pressed. */
export function mark({ at: [x, y], who }: Stander, on: boolean, fine: Fine) {
  const [edge, line] = on ? [5.4, 3] : [3.2, 1.5];
  return [
    ring(x, y, fine, "me-edge", { pixels: edge, feet: 0.4, wide: 2 }),
    ring(x, y, fine, who === "me" ? "me" : "tape", {
      pixels: line,
      feet: 0.18,
      wide: 1.2,
    }),
  ];
}

/** How long the way back is, and how strong each second of it, the newest first. */
export const BACK = 3;
const STRONG = [1, 0.7, 0.42];

/** The way everybody came: fading backwards, broken where nothing is known, in
 * dashes where they were not seen. All of it waits for a minute on its way. */
export function ways(
  layers: Pick<Layers, "trail" | "held">,
  all: Stander[],
  at: number,
  fine: Fine,
  trim: number,
  cuts?: Cuts,
): Piece[] {
  const start = Math.max(0, at - BACK);
  if (!layers.held(start, at)) return [];
  return all.flatMap((one) => {
    // A path in other hands since then is not this skater's way.
    const cut = Math.max(
      0,
      ...(cuts ?? [])
        .filter(
          ([path, from]) => path === one.id && from <= Math.round(at * 10),
        )
        .map(([, from]) => from / 10),
    );
    const from = Math.max(start, cut);
    const points = layers.trail(
      one.key ?? { path: one.id },
      one.key ? start : from,
      at + 0.1,
    );
    const paint = one.who === "me" ? "me" : "way";
    const drawn = (
      line: Spot[],
      half: { feet: number; pixels: number },
      edge: { feet: number; pixels: number } | undefined,
      alpha: number,
    ) =>
      band(line, () => half, edge, fine, paint, "me-edge", alpha).map(
        (shape): Piece =>
          shape.paint === "way" ? { ...shape, fill: one.color } : shape,
      );
    /** How strong it is this long before now. */
    const strength = (back: number) =>
      STRONG[Math.min(BACK - 1, Math.max(0, Math.floor(back)))] as number;
    const guessed = pieces(points, 0.1, (p) => p.as === "faint").flatMap(
      (line) => {
        const dashes: Piece[] = [];
        for (
          let k = Math.ceil((line[0]?.q ?? 0) * 5);
          k / 5 + 0.1 <= Math.min(line.at(-1)?.q ?? 0, at) + 1e-6;
          k++
        )
          dashes.push(
            ...drawn(
              between(line, k / 5, k / 5 + 0.1),
              { feet: 0.4, pixels: 1 },
              { feet: 0.12, pixels: 0.8 },
              strength(at - k / 5 - 0.1),
            ),
          );
        return dashes;
      },
    );
    const sure = pieces(points, 0.2, (p) => p.as === "there").flatMap(
      (piece) => {
        const last = piece.at(-1)?.q ?? 0;
        const first = piece[0]?.q ?? 0;
        const cut = between(piece, first, Math.min(last, at));
        // Older than now: it ends where they were last seen.
        const line = last >= at - 0.11 ? short(cut, trim) : cut;
        const end = line.at(-1)?.q ?? 0;
        return STRONG.flatMap((alpha, i) =>
          drawn(
            between(line, Math.max(first, at - i - 1), Math.min(end, at - i)),
            { feet: 0.5, pixels: 2 },
            // A white sweater's way has only its edge to be seen by on the ice.
            { feet: 0.2, pixels: 1.7 },
            alpha,
          ),
        ).reverse();
      },
    );
    return [...guessed, ...sure];
  });
}

export const PLATE = 26;
/** As wide as its number needs. */
export const plateWidth = ({ to, feet }: Pick<Distance, "to" | "feet">) =>
  36 + String(feet).length * 9 + (to === "net" ? 20 : 0);

type Seated = { line: Line; w: number };

/** Where each number stands on its own line: always whole in the picture, never on
 * another number, and beside the skaters and the other lines where there is room.
 * None where no part of its line is in the picture. */
export function seat(
  lines: Seated[],
  stage: { w: number; h: number },
  safe: Safe,
  taken: Box[],
): (Box | undefined)[] {
  const steps = Array.from({ length: 41 }, (_, i) => i / 40);
  const inside = (x: number, y: number) =>
    whole({ x, y, w: 0, h: 0 }, stage, safe);
  const on = lines.map(({ line: [a, b] }) =>
    steps
      .map((t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }))
      .filter(({ x, y }) => inside(x, y)),
  );
  const seats: (Box | undefined)[] = lines.map(() => undefined);
  // The shortest first: it has the fewest places to go.
  const order = lines
    .map((_, i) => i)
    .sort((a, b) => (on[a]?.length ?? 0) - (on[b]?.length ?? 0));
  for (const i of order) {
    const spots = on[i] ?? [];
    const { w } = lines[i] as Seated;
    const placed = seats.filter((one): one is Box => !!one);
    let best = Infinity;
    for (const [n, { x, y }] of spots.entries())
      for (const [dx, dy] of [
        [0, 0],
        [0, -1],
        [0, 1],
        [-1, 0],
        [1, 0],
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
        [0, -2],
        [0, 2],
      ] as const) {
        const box = {
          x: x - w / 2 + dx * (w / 2 + 8),
          y: y - PLATE / 2 + dy * (PLATE / 2 + 6),
          w,
          h: PLATE,
        };
        // A hand's breadth from the edge and from the next number.
        const roomy = { x: box.x - 4, y: box.y - 4, w: w + 8, h: PLATE + 8 };
        if (!whole(roomy, stage, safe) || !clear(roomy, placed, [])) continue;
        const cost =
          Math.abs(n / Math.max(1, spots.length - 1) - 0.5) +
          (Math.abs(dx) + Math.abs(dy)) * 0.35 +
          taken.filter((one) => !clear(box, [one], [])).length * 3 +
          // On another's line it would be read as that one's number.
          lines.filter((o, j) => j !== i && !clear(box, [], [o.line])).length *
            2;
        if (cost < best) {
          best = cost;
          seats[i] = box;
        }
      }
  }
  return seats;
}

/** Whose place was pressed: of those it falls on, the one whose middle is nearest. */
export function under<T extends Box>(targets: T[], x: number, y: number) {
  const off = (box: Box) =>
    Math.hypot(box.x + box.w / 2 - x, box.y + box.h / 2 - y);
  return targets
    .filter(
      (box) =>
        x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h,
    )
    .sort((a, b) => off(a) - off(b))[0];
}

/** What both pictures get while the film stands still. */
export type Pause = {
  all: Stander[];
  /** Who is pressed. */
  one?: Stander;
  /** Where the puck is on the ice: no number stands on it. */
  puck?: XY;
  lines: Distance[];
  /** Presses somebody; the same one again puts it away. */
  press(id: number): void;
  away(): void;
  /** Everybody's last seconds, from above. */
  back: { on: boolean; turn(): void };
  ways(fine: Fine, trim: number): Piece[];
};
