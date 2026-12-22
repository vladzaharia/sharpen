import type { ReplayReturn } from "../data";
import { atEvent } from "./game-log";
import type { Jump, Window } from "./timeline";

/** The ways to watch one film. */
export type Way = "film" | "question" | "line" | "heat" | "events";

/** What a page that was left for a drill comes back to. */
export function firstWay(
  chart: ReplayReturn["chart"],
  playerView: boolean,
  studying: boolean,
): Way {
  if (studying) return "question";
  if (!playerView) return "film";
  return chart?.mode === "line" ? "line" : "heat";
}

/** The last thing that happened, for as long as it is news. */
export function happened(entries: readonly Jump[], now: number, news = 8) {
  const last = entries.findLast(
    (entry) => entry.shift === undefined && atEvent(entry) <= now + 0.05,
  );
  return last && now - atEvent(last) <= news ? last : undefined;
}

/** The moment before or after. One that has just begun is not "before". */
export function neighbor(
  entries: readonly Jump[],
  now: number,
  direction: 1 | -1,
) {
  const stops = entries.filter((entry) => entry.shift === undefined);
  return direction > 0
    ? stops.find((entry) => atEvent(entry) > now + 0.5)
    : stops.findLast((entry) => atEvent(entry) < now - 2);
}

/** What the strip shows: a short stretch whole, of a long one the part around
 * the playhead. */
export function stripWindow(range: Window, now: number, span = 30): Window {
  const { start, end } = range;
  if (end - start <= span * 1.5) return range;
  const from = Math.max(start, Math.min(end - span, now - span / 2));
  return { start: from, end: from + span };
}

/** The recording without its gaps, as parts of the whole. */
export function gaps(spans: readonly Window[]) {
  return spans.slice(1).flatMap((span, i) => {
    const before = spans[i];
    return before && span.start - before.end > 0.05
      ? [{ start: before.end, end: span.start }]
      : [];
  });
}

/** How the game ended, from the goals of its record. */
export function outcome(goals: readonly { forTeam: boolean }[]) {
  const us = goals.filter((goal) => goal.forTeam).length;
  const them = goals.length - us;
  const word = us > them ? "Won" : us < them ? "Lost" : "Tied";
  return `${word} ${us}–${them}`;
}

/** The coaching stop closest to now: the next one, else the last. */
export function nearestStudy(entries: readonly Jump[], now: number) {
  const studies = entries.filter(
    (entry) => entry.moment || entry.play || entry.highlight,
  );
  return studies.find((entry) => atEvent(entry) >= now - 1) ?? studies.at(-1);
}
