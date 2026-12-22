import type { MotionPoint } from "../../../../src/team/coaching/replay-motion";
import { duringShifts, type Log, within } from "./game-log";
import { visibleEntries } from "./route-data";
import { canUseShifts } from "./scope";
import type { Jump, Window } from "./timeline";

const made = (entry: Jump, ...kinds: string[]) =>
  !!entry.highlight && kinds.includes(entry.highlight.kind);

/** What happened. A stretch on the puck is no event: it comes with "Puck". */
export const kinds = [
  { id: "all", name: "All", test: (e: Jump) => !e.control },
  {
    id: "goals",
    name: "Goals",
    test: (e: Jump) => !!e.goal || made(e, "goal"),
  },
  { id: "moves", name: "Highlights", test: (e: Jump) => !!e.highlight },
  { id: "shots", name: "Shots", test: (e: Jump) => made(e, "shot") },
  { id: "passes", name: "Passes", test: (e: Jump) => made(e, "pass") },
  {
    id: "puck",
    name: "Puck",
    test: (e: Jump) => !!e.control || made(e, "takeaway", "recovery"),
  },
  {
    id: "coach",
    name: "Coaching",
    test: (e: Jump) => !!(e.play || e.moment),
  },
] as const;
export type Kind = (typeof kinds)[number]["id"];

/** Of the whole game, of mine, during the shifts, or while a jersey is in view. */
const views = ["game", "mine", "ice", "visible"] as const;
export type View = (typeof views)[number];

/** Both choices stand in one word, so that a saved place of before still opens. */
export function readFilter(filter: string): { kind: Kind; view: View } {
  const parts = filter.split("+");
  return {
    kind: kinds.find(({ id }) => parts.includes(id))?.id ?? "all",
    view: views.find((id) => parts.includes(id)) ?? "game",
  };
}
export const writeFilter = ({ kind, view }: { kind: Kind; view: View }) =>
  view === "game" ? kind : kind === "all" ? view : `${view}+${kind}`;

/** What the line of the whole game sets apart for this choice. */
export function marked(filter: string) {
  const { kind } = readFilter(filter);
  if (kind === "shots") return "shot";
  return kind === "goals" || kind === "moves" ? "goal" : undefined;
}

// The queue behind a decision and the visible list must agree, even when the
// review window starts outside the shift or two kits reuse a number.
export function viewEvents(
  log: Log,
  view: View,
  scope?: Window,
  observations?: MotionPoint[],
  shirt?: number,
) {
  if (view === "ice" && canUseShifts(log, scope)) return duringShifts(log);
  const feed = within(log, scope).filter((e) => e.shift === undefined);
  if (view === "mine")
    return feed.filter(
      (e) => e.moment?.scope === "You" || e.control === "player",
    );
  if (view !== "visible") return feed;
  return observations?.length && shirt !== undefined
    ? visibleEntries(feed, observations, shirt, scope)
    : [];
}
export function reviewEvents(
  log: Log,
  filter: string,
  scope?: Window,
  observations?: MotionPoint[],
  shirt?: number,
) {
  const { kind, view } = readFilter(filter);
  const test = kinds.find(({ id }) => id === kind)?.test;
  const feed = viewEvents(log, view, scope, observations, shirt);
  return test ? feed.filter(test) : feed;
}
export function nextMoment(entries: Jump[], id: string) {
  const at = entries.findIndex((j) => j.moment?.id === id);
  return at < 0 ? undefined : entries.slice(at + 1).find((j) => j.moment);
}
