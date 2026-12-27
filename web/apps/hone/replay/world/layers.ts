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
  /** Who this is, for `trail`: the sweater, or the path where no number is
   * carried. It is never anybody else's; where nobody can tell, the trail ends. */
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

/** Somebody by number, or a path without one, and where they have a place. */
type Someone = {
  key: string;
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
  shifts,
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
  /** The shifts the route gives this viewer, for staff the team's; none where they were not read. */
  shifts: Shift[];
}) {
  const own = new Set(mine);
  const two = new Set(twice.map(([color, number]) => `${color} ${number}`));
  const ordered = [...shifts].sort((a, b) => a.on - b.on);
  const myOwn = ordered.filter((s) => s.mine);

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
    const mark = onFilm(head, ice);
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
    const rows = [...held.values()].flatMap((one) => one.numbers ?? []);
    const numbered = new Set(rows.map((row) => row[0]));
    const ours = new Set(
      paths.flatMap(([id, , , side]) => (numbered.has(id) ? [side] : [])),
    );
    const found = new Map<string, Someone>();
    const put = (
      key: string,
      who: Pick<Someone, "side" | "number">,
      moment: number,
      here: { path: number; kind: OnIce["kind"] },
    ) => {
      const one = found.get(key) ?? { key, ...who, at: new Map(), moments: [] };
      found.set(key, one);
      // Two under one key at a moment are two people: the second has its own.
      if (one.at.has(moment)) put(`${key} p${here.path}`, who, moment, here);
      else one.at.set(moment, here);
    };
    for (const [id, kind, , side, , first, last] of paths) {
      if (!side || !ours.has(side)) continue;
      if (kind === "official" || kind === "other") continue;
      const worn = rows.filter((row) => row[0] === id);
      for (const n of held.keys())
        for (
          let m = Math.max(first, n * MINUTE);
          m <= Math.min(last, (n + 1) * MINUTE - 1);
          m++
        ) {
          if (!record.show(id, m / RATE)) continue;
          const row = worn.find(([, , , a, b]) => m >= a && m <= b);
          const number = row?.[1] ?? null;
          // A sweater two wear is told apart by the path, so that the key of
          // neither passes to the other.
          const key =
            number === null
              ? `p${id}`
              : two.has(`${row?.[2]} ${number}`)
                ? `${side} ${number} p${id}`
                : `${side} ${number}`;
          put(key, { side, number }, m, {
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

  /** Where somebody is at a moment, or was before a gap they come back from. */
  const spotOf = ({ at, moments }: Someone, moment: number) => {
    const here = at.get(moment);
    if (here) return { ...here, gap: false };
    let [low, high] = [0, moments.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((moments[mid] as number) < moment) low = mid + 1;
      else high = mid;
    }
    const [before, after] = [moments[low - 1], moments[low]];
    if (before === undefined || after === undefined) return;
    if (after - before - 1 > GAP) return;
    const last = at.get(before);
    return last && { ...last, gap: true };
  };

  /** My shift at this moment that this path is in. */
  const myShift = (path: number, moment: number) =>
    myOwn.find(
      (s) =>
        s.on <= moment && moment <= s.off && s.parts.some(([p]) => p === path),
    )?.id;

  /** A key's place: its path's, or between two of them their shift's filled way. */
  const ofKey = (key: string, moment: number) => {
    const at = moment / RATE;
    known ??= everybody();
    const one = known.find((o) => o.key === key);
    if (!one || !isHeld(minute(moment))) return gap(at);
    const here = one.at.get(moment);
    if (here) return ofPath(here.path, moment);
    const worn = new Set([...one.at.values()].map((v) => v.path));
    const shift = ordered.find(
      (s) =>
        s.on <= moment && moment <= s.off && s.parts.some(([p]) => worn.has(p)),
    );
    const spot = shift && filled(shift, moment);
    return spot ? point(at, "faint", spot) : gap(at);
  };

  return {
    /** Ten points a second from `from` to `to`, oldest first, all of them. */
    trail(who: { shift: number } | string, from: number, to: number): Point[] {
      const shift =
        typeof who === "string"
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
        spots.flatMap(({ spot }) => (spot.gap ? [] : [spot.path])),
      );
      return spots
        .filter(({ spot }) => !spot.gap || !here.has(spot.path))
        .map(({ one, spot }): OnIce => {
          const shift = myShift(spot.path, moment);
          const isOwn = shift !== undefined || own.has(spot.path);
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
