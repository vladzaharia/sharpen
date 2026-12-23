import type { ReplayReturn } from "../data";
import { atEvent, highlightId } from "./game-log";
import type { Jump, Window } from "./timeline";

/** The ways to watch one film. */
export type Way = "film" | "question" | "line" | "heat" | "events";

/** The film, unless a page that was left for a drill comes back to another
 * way. The heat map opens only from a control that names it. */
export function firstWay(
  chart: ReplayReturn["chart"],
  studying: boolean,
  left?: Way,
  map?: boolean,
): Way {
  if (studying) return "question";
  if (left && left !== "question") return left;
  return chart?.mode ?? (map ? "line" : "film");
}

const switches = new Set([" ", "k", "f", "m", "a", "s"]);
/** A key that is held repeats itself, which would turn a switch over and over.
 * The keys that move the film are meant to repeat. */
export const heldSwitch = ({
  key,
  repeat,
}: {
  key: string;
  repeat?: boolean;
}) => !!repeat && switches.has(key.toLowerCase());

/** A shift and a stretch with the puck are spans of the film, not moments. */
export const isMoment = (entry: Jump) =>
  entry.shift === undefined && !entry.control;

/** Which question stands open. The same answer read again brings new objects
 * for the same one. */
export function stopKey(
  moment?: { id: string },
  play?: { start: number },
  highlight?: Parameters<typeof highlightId>[0],
) {
  if (moment) return moment.id;
  if (play) return `play-${play.start}`;
  return highlight && highlightId(highlight);
}

/** The last thing that happened, for as long as it is news. */
export function happened(entries: readonly Jump[], now: number, news = 8) {
  const last = entries.findLast(
    (entry) => isMoment(entry) && atEvent(entry) <= now + 0.05,
  );
  return last && now - atEvent(last) <= news ? last : undefined;
}

/** Where the film starts when a question is picked. */
const approach = (e: Jump) =>
  e.moment?.start ??
  e.play?.start ??
  (e.highlight ? e.highlight.before - 2 : atEvent(e));

/** The moment before or after. One that has just begun is not "before". */
export function neighbor(
  entries: readonly Jump[],
  now: number,
  direction: 1 | -1,
  open?: string,
) {
  const stops = entries.filter(isMoment);
  // A question starts the film before the moment it is listed at. While that
  // approach shows, "next" goes on from the moment, not back to it.
  const asked =
    direction > 0 && open
      ? stops.find((e) => stopKey(e.moment, e.play, e.highlight) === open)
      : undefined;
  if (asked && now >= approach(asked) && now < atEvent(asked))
    now = atEvent(asked);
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
