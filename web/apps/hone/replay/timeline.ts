import type { ReplayIndex } from "../../../../src/team/coaching/replay-format";
import {
  replayPartLimit,
  validReplayManifest,
} from "../../../../src/team/coaching/replay-format";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import { filmClock } from "../../../../src/team/film-facts";
import { scoring } from "../scrimmages/footage";
import type { Moment } from "./moments";

// Timestamps always name the visible second. Duration estimates may round.
export function replayClock(seconds: number) {
  return filmClock(Math.floor(seconds + 1e-7));
}
export type Jump = {
  at: number;
  stamp?: number;
  name: string;
  detail?: string;
  play?: ReplayPlay;
  moment?: Moment;
  end?: number;
};
export type Window = { start: number; end: number };
export function validIndex(v: unknown): v is ReplayIndex {
  if (!v || typeof v !== "object" || !("parts" in v) || !Array.isArray(v.parts))
    return false;
  let prev = -1;
  for (const part of v.parts) {
    if (
      !part ||
      typeof part !== "object" ||
      !Number.isInteger(part.index) ||
      part.index <= prev ||
      part.index >= replayPartLimit ||
      Object.keys(part).length !== (Object.hasOwn(part, "plain") ? 4 : 3)
    )
      return false;
    prev = part.index;
  }
  return validReplayManifest({
    ...v,
    parts: v.parts.map(({ start, seconds, plain }) => ({
      start,
      seconds,
      ...(plain !== undefined && { plain }),
    })),
  });
}

export function ranges(index: ReplayIndex, window?: Window) {
  const list: Window[] = [];
  for (const p of index.parts) {
    const start = Math.max(window?.start ?? 0, p.start);
    const end = Math.min(window?.end ?? index.seconds, p.start + p.seconds);
    if (end <= start) continue;
    const last = list.at(-1);
    if (last && start <= last.end + 1e-6) last.end = end;
    else list.push({ start, end });
  }
  return list;
}

export function seekable(list: Window[], at: number, backward = false) {
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if (!w) continue;
    if (at < w.start) {
      const before = list[i - 1];
      if (backward && before)
        return Math.max(before.start, before.end - 1 / 30);
      return w.start;
    }
    if (at < w.end - 1e-7) return at;
  }
  const last = list.at(-1);
  return last ? Math.max(last.start, last.end - 1 / 30) : 0;
}

export function events(
  session: Scrimmage | undefined,
  number: string | undefined,
  plays: ReplayPlay[],
  extra: Jump[],
) {
  const groups: {
    id: string;
    name: string;
    estimated?: number;
    items: Jump[];
  }[] = [];
  if (plays.length)
    groups.push({
      id: "plays",
      name: "Plays",
      items: plays.map((play) => ({
        name: play.title,
        at: play.start,
        end: play.end,
        detail: play.focus,
        play,
      })),
    });
  if (extra.length)
    groups.push({ id: "moments", name: "Key moments", items: extra });
  if (session) {
    const { goals } = scoring(session);
    if (goals.length)
      groups.push({
        id: "goals",
        name: "Goals",
        items: goals.map((g) => ({
          at: g.watchAt ?? g.at,
          stamp: g.at,
          name: `${g.title} · ${g.detail}`,
        })),
      });
    const skater = session.skaters.find((s) => String(s.number) === number);
    if (skater)
      groups.push({
        id: "shifts",
        name: "Shifts",
        estimated: skater.estimatedEdges,
        items: skater.shiftStarts.map((at, i) => {
          const duration = skater.shiftSeconds[i];
          return {
            at,
            name: `Shift ${i + 1} · #${skater.number}`,
            detail: duration === undefined ? "" : `${filmClock(duration)} long`,
          };
        }),
      });
  }
  return groups;
}
