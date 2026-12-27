// The layers the video player draws from: a trail, who is on the ice, my own
// shifts and what is known of the puck. It reads nothing by itself: the opened
// record, the head, the held minutes, the shifts and the viewer's figures are
// handed in.

import {
  MINUTE,
  RATE,
  type SentHead,
  type Shift,
  type XY,
} from "../../../../../src/team/coaching/record/form";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import type { Minutes } from "./load";
import { onFilm } from "./puck";
import type { Whose } from "./view";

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
  shift: number;
  side: "a" | "b";
  kind: "skater" | "goalie";
  number: number | null;
  mine: boolean;
};

type Playing = Shift & { side: OnIce["side"]; kind: OnIce["kind"] };

const playing = (s: Shift): s is Playing =>
  s.side !== null && (s.kind === "skater" || s.kind === "goalie");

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
  held,
  mine,
  shifts,
}: {
  record: Pick<GameRecord, "show" | "movement" | "puck">;
  head: SentHead;
  held: Minutes;
  /** The head answer's `figures`: the viewer's own paths. "all" names nobody. */
  mine: Whose;
  /** The record's shifts, as the route gives them to this viewer. */
  shifts: Shift[];
}) {
  const own = new Set(mine === "all" ? [] : mine);
  const isMine = (s: Shift) => s.parts.some(([path]) => own.has(path));
  const players = shifts.filter(playing).sort((a, b) => a.on - b.on);

  /** The game's last moment counts to the last minute. */
  const minute = (moment: number) =>
    Math.max(
      0,
      Math.min(Math.floor(moment / MINUTE), head.parts.places.files - 1),
    );
  const isHeld = (n: number) => {
    const one = held.get(n);
    return !!one?.places && (!head.parts.puck || one.puck !== undefined);
  };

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
    const spot = record.show(part[0], at);
    if (!spot) return gap(at);
    return point(
      at,
      spot.as === "seen" ? "there" : "faint",
      [spot.x, spot.y],
      record.movement(part[0], at)?.speed ?? null,
    );
  };

  /** The sweater from the held minute only: the row at this moment, else the
   * one number the shift's paths carry in it. */
  const numberOf = (shift: Shift, moment: number) => {
    const rows = held.get(minute(moment))?.numbers ?? [];
    const onShift = rows.filter(([path, , , first, last]) =>
      shift.parts.some(([p, a, b]) => p === path && first <= b && last >= a),
    );
    const now = onShift.find(
      ([path, , , first, last]) =>
        moment >= first &&
        moment <= last &&
        shift.parts.some(
          ([p, a, b]) => p === path && moment >= a && moment <= b,
        ),
    );
    if (now) return now[1];
    const numbers = new Set(onShift.map((row) => row[1]));
    return numbers.size === 1 ? (onShift[0]?.[1] ?? null) : null;
  };

  return {
    /** Ten points a second from `from` to `to`, oldest first, all of them. */
    trail(who: { shift: number } | "puck", from: number, to: number): Point[] {
      const shift =
        who === "puck" ? undefined : players.find((s) => s.id === who.shift);
      const points: Point[] = [];
      const last = Math.floor(to * RATE + 1e-6);
      for (let m = Math.ceil(from * RATE - 1e-6); m <= last; m++)
        points.push(who === "puck" ? ofPuck(m) : ofShift(shift, m));
      return points;
    },
    /** Who is on the ice, by number, those without one last. */
    on(at: number): OnIce[] {
      const moment = Math.floor(at * RATE + 0.5);
      return players
        .filter((s) => s.on <= moment && moment <= s.off)
        .map((s) => ({
          shift: s.id,
          side: s.side,
          kind: s.kind,
          number: numberOf(s, moment),
          mine: isMine(s),
        }))
        .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || 0);
    },
    /** The viewer's shifts in order, seconds of the film, through gaps. */
    myShifts() {
      return players
        .filter(isMine)
        .map((s) => ({ shift: s.id, from: s.on / RATE, to: s.off / RATE }));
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
