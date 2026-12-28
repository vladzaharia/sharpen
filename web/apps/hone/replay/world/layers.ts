// The layers the video player draws from: a trail, who is on the ice, my own
// shifts and what is known of the puck. It reads nothing by itself: the opened
// record, the head, the paths, the held minutes, the shifts and the viewer's
// figures are handed in.

import {
  MINUTE,
  type PathRow,
  RATE,
  type SentHead,
  type Shift,
  type XY,
} from "../../../../../src/team/coaching/record/form";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import type { ReplayView } from "../../../../../src/team/coaching/replay-format";
import type { Minutes } from "./load";
import { onFilm } from "./puck";

/** there: draw it. faint: known less surely; from above only. none: draw
 * nothing here, and no line across it. */
export type As = "there" | "faint" | "none";

export type Point = {
  /** Seconds of the film. */
  at: number;
  as: As;
  /** Feet. */
  ice: XY | null;
  /** The panorama's pixels; null: outside it. */
  film: XY | null;
  /** Feet a second; null: not known, or not the viewer's to see. */
  speed: number | null;
};

export type OnIce = {
  /** Who this is, for `trail`: the sweater where one is carried, on a path or
   * the paths of one shift. It is never anybody else's; where nobody can tell,
   * the trail ends. */
  key: string;
  /** Only on the viewer's own. */
  shift?: number;
  side: "a" | "b";
  kind: "skater" | "goalie";
  number: number | null;
  mine: boolean;
};

/** Moments somebody stays on through a gap: 3 s. */
const GAP = 3 * RATE;

/** What one key stands for, and where it has a place. */
type Someone = {
  key: string;
  /** The sweater, where one of ours wears it; else the key. A gap is bridged
   * to the same. */
  as: string;
  /** The shift, of those given, that holds its paths together. */
  shift: Shift | undefined;
  side: OnIce["side"];
  number: number | null;
  at: Map<number, { path: number; kind: OnIce["kind"] }>;
  /** The moments of `at`, in order. */
  moments: number[];
};

/** A filled way at a moment: tenths of a foot, the first whole and then steps. */
function filled(shift: Shift, moment: number): XY | null {
  for (const { from, x, y } of shift.fill) {
    const i = moment - from;
    if (i < 0 || i >= x.length) continue;
    const sum = (steps: number[]) =>
      steps.slice(0, i + 1).reduce((a, b) => a + b, 0) / 10;
    return [sum(x), sum(y)];
  }
  return null;
}

export function layers({
  record,
  head,
  paths,
  held,
  mine,
  twice = [],
  cuts = [],
  shifts,
  view,
}: {
  record: Pick<GameRecord, "show" | "movement" | "puck">;
  head: SentHead;
  /** The record's paths. */
  paths: PathRow[];
  held: Minutes;
  /** The head answer's `own`: the paths of the viewer's own sweater. */
  mine: number[];
  /** The head answer's `twice`: sweaters two of ours wear at once. */
  twice?: [color: number, number: number][];
  /** The head answer's `cuts`: from this moment on a path is in other hands. */
  cuts?: [path: number, moment: number][];
  /** The shifts the route gives this viewer, for staff the team's; none where they were not read. */
  shifts: Shift[];
  /** The film's span, where its index names one. */
  view?: ReplayView;
}) {
  const own = new Set(mine);
  const two = new Set(twice.map(([color, number]) => `${color} ${number}`));
  const ordered = [...shifts].sort((a, b) => a.on - b.on);
  const myOwn = ordered.filter((s) => s.mine);

  const cutAt = new Map<number, number[]>();
  for (const [path, moment] of [...cuts].sort((a, b) => a[1] - b[1]))
    cutAt.set(path, [...(cutAt.get(path) ?? []), moment]);
  /** The name of the stretch of a path, between cuts, that a moment is in. */
  const piece = (path: number, moment: number) => {
    const from = cutAt.get(path)?.findLast((cut) => cut <= moment);
    return from === undefined ? `p${path}` : `p${path}@${from}`;
  };
  const holds = new Map(
    ordered.flatMap((s) => s.parts.map(([p, first]) => [piece(p, first), s])),
  );

  const rows = [...held.values()].flatMap((one) => one.numbers ?? []);
  /** The number a held minute says over a path at a moment; null: none. */
  const worn = (path: number, moment: number) =>
    rows.find(
      ([id, , , a, b]) => id === path && moment >= a && moment <= b,
    )?.[1] ?? null;

  /** The game's last moment counts to the last minute. */
  const minute = (moment: number) =>
    Math.max(
      0,
      Math.min(Math.floor(moment / MINUTE), head.parts.places.files - 1),
    );
  /** The places are there. The puck's part is only the puck's: without it a
   * skater is drawn all the same. */
  const isHeld = (n: number) => !!held.get(n)?.places;

  const gap = (at: number): Point => ({
    at,
    as: "none",
    ice: null,
    film: null,
    speed: null,
  });
  const point = (
    at: number,
    as: As,
    ice: XY,
    speed: number | null = null,
  ): Point => {
    const mark = onFilm(head, ice, view);
    return { at, as, ice, film: mark && [mark.x, mark.y], speed };
  };

  const ofPuck = (moment: number) => {
    const at = moment / RATE;
    const spot = record.puck(at);
    if (!spot) return gap(at);
    return point(at, spot.as === "seen" ? "there" : "faint", [spot.x, spot.y]);
  };

  const ofPath = (path: number, moment: number) => {
    const at = moment / RATE;
    const spot = record.show(path, at);
    if (!spot) return gap(at);
    return point(
      at,
      spot.as === "seen" ? "there" : "faint",
      [spot.x, spot.y],
      record.movement(path, at)?.speed ?? null,
    );
  };

  const ofShift = (shift: Shift | undefined, moment: number) => {
    const at = moment / RATE;
    if (!shift || moment < shift.on || moment > shift.off) return gap(at);
    if (!isHeld(minute(moment))) return gap(at);
    const part = shift.parts.find(
      ([, first, last]) => moment >= first && moment <= last,
    );
    if (!part) {
      const spot = filled(shift, moment);
      return spot ? point(at, "faint", spot) : gap(at);
    }
    return ofPath(part[0], moment);
  };

  /** Everybody of our side with a place in the held minutes. Our side is the
   * one the number rows are on: the other side's are never sent. */
  const everybody = () => {
    const numbered = new Set(rows.map((row) => row[0]));
    const ours = new Set(
      paths.flatMap(([id, , , side]) => (numbered.has(id) ? [side] : [])),
    );
    const found = new Map<string, Someone>();
    for (const [id, kind, , side, , first, last] of paths) {
      if (!side || !ours.has(side)) continue;
      if (kind === "official" || kind === "other") continue;
      const said = rows.filter((row) => row[0] === id);
      for (const n of held.keys())
        for (
          let m = Math.max(first, n * MINUTE);
          m <= Math.min(last, (n + 1) * MINUTE - 1);
          m++
        ) {
          if (!record.show(id, m / RATE)) continue;
          const row = said.find(([, , , a, b]) => m >= a && m <= b);
          const number = row?.[1] ?? null;
          const stretch = piece(id, m);
          const shift = holds.get(stretch);
          const [start] = shift?.parts ?? [];
          const hold = start ? piece(start[0], start[1]) : stretch;
          const key = number === null ? hold : `${side} ${number} ${hold}`;
          const one = found.get(key) ?? {
            key,
            as:
              number === null || two.has(`${row?.[2]} ${number}`)
                ? key
                : `${side} ${number}`,
            shift,
            side,
            number,
            at: new Map(),
            moments: [],
          };
          found.set(key, one);
          one.at.set(m, {
            path: id,
            kind: kind === "goalie" ? "goalie" : "skater",
          });
        }
    }
    const all = [...found.values()];
    for (const one of all)
      one.moments = [...one.at.keys()].sort((a, b) => a - b);
    return all;
  };
  let known: Someone[] | undefined;

  /** The index of the first moment from `moment` on. */
  const from = (moments: number[], moment: number) => {
    let [low, high] = [0, moments.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((moments[mid] as number) < moment) low = mid + 1;
      else high = mid;
    }
    return low;
  };

  /** Where somebody is at a moment, or was before a gap they come back from. */
  const spotOf = ({ as, at, moments }: Someone, moment: number) => {
    const here = at.get(moment);
    if (here) return { ...here, when: moment, gap: false };
    const before = moments[from(moments, moment) - 1];
    if (before === undefined || moment - before > GAP) return;
    const after = Math.min(
      ...(known ?? []).flatMap((o) =>
        o.as === as ? [o.moments[from(o.moments, moment)] ?? Infinity] : [],
      ),
    );
    if (after - before - 1 > GAP) return;
    const last = at.get(before);
    return last && { ...last, when: before, gap: true };
  };

  /** My shift that has this path at this moment. */
  const myShift = (path: number, moment: number) =>
    myOwn.find((s) =>
      s.parts.some(
        ([p, first, last]) => p === path && first <= moment && moment <= last,
      ),
    )?.id;

  /** A key's place: its path's, or between two of them their shift's filled way. */
  const ofKey = (key: string, moment: number) => {
    const at = moment / RATE;
    known ??= everybody();
    const one = known.find((o) => o.key === key);
    if (!one || !isHeld(minute(moment))) return gap(at);
    const here = one.at.get(moment);
    if (here) return ofPath(here.path, moment);
    const { shift, number } = one;
    if (!shift) return gap(at);
    // The way is drawn only between two places that carry the key's number.
    const before = shift.parts.findLast(([, , last]) => last < moment);
    const after = shift.parts.find(([, first]) => first > moment);
    if (!before || !after) return gap(at);
    if (worn(before[0], before[2]) !== number) return gap(at);
    if (worn(after[0], after[1]) !== number) return gap(at);
    const spot = filled(shift, moment);
    return spot ? point(at, "faint", spot) : gap(at);
  };

  return {
    /** Resolve a roster choice only while its exact shift key is present.
     * The roster may also list a sweater through a short gap. */
    pathAt(key: string, at: number) {
      const moment = Math.round(at * RATE);
      known ??= everybody();
      const path = known.find((one) => one.key === key)?.at.get(moment)?.path;
      if (path === undefined || !isHeld(minute(moment))) return;
      if (record.show(path, at)) return path;
    },
    /** Ten points a second from `from` to `to`, oldest first, all of them. */
    trail(
      who: { shift: number } | { path: number } | string,
      from: number,
      to: number,
    ): Point[] {
      const shift =
        typeof who === "string" || "path" in who
          ? undefined
          : ordered.find((s) => s.id === who.shift);
      const points: Point[] = [];
      const last = Math.floor(to * RATE + 1e-6);
      for (let m = Math.ceil(from * RATE - 1e-6); m <= last; m++)
        points.push(
          who === "puck"
            ? ofPuck(m)
            : typeof who === "string"
              ? ofKey(who, m)
              : "path" in who
                ? isHeld(minute(m))
                  ? ofPath(who.path, m)
                  : gap(m / RATE)
                : ofShift(shift, m),
        );
      return points;
    },
    /** Who is on the ice, by number, those without one last. */
    on(at: number): OnIce[] {
      const moment = Math.floor(at * RATE + 0.5);
      known ??= everybody();
      const spots = known.flatMap((one) => {
        const spot = spotOf(one, moment);
        return spot ? [{ one, spot }] : [];
      });
      // Somebody listed where they are is not also listed where they were.
      const here = new Set(
        spots.flatMap(({ one, spot }) => (spot.gap ? [] : [spot.path, one.as])),
      );
      const gone = new Map(
        spots
          .filter(({ spot }) => spot.gap)
          .sort((a, b) => a.spot.when - b.spot.when)
          .map((found) => [found.one.as, found]),
      );
      return spots
        .filter(
          (found) =>
            !found.spot.gap ||
            (!here.has(found.spot.path) &&
              !here.has(found.one.as) &&
              gone.get(found.one.as) === found),
        )
        .map(({ one, spot }): OnIce => {
          const shift = myShift(spot.path, spot.when);
          // A path that changes hands is mine only where a shift of mine is.
          const isOwn =
            shift !== undefined ||
            (own.has(spot.path) && !cutAt.has(spot.path));
          return {
            key: one.key,
            ...(shift !== undefined && { shift }),
            side: one.side,
            kind: spot.kind,
            number: one.number,
            mine: isOwn,
          };
        })
        .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || 0);
    },
    /** The viewer's shifts in order, seconds of the film, through gaps. */
    myShifts() {
      return myOwn.map((s) => ({
        shift: s.id,
        from: s.on / RATE,
        to: s.off / RATE,
      }));
    },
    /** Whether the minutes from `from` to `to` are held; if not, wait. */
    held(from: number, to: number): boolean {
      const last = minute(Math.floor(to * RATE));
      for (let n = minute(Math.floor(from * RATE)); n <= last; n++)
        if (!isHeld(n)) return false;
      return true;
    },
    /** From the head; null: nothing is said of a puck in this record. */
    puck: head.puck ?? null,
  };
}
