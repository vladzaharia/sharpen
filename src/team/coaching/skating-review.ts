import { counted } from "../../copy";
import { monthDay } from "../../core/game-clock";
import { filmClock } from "../film-facts";
import { validColor } from "./replay-print";
import { personalSession } from "./review-summary";
import { type Scrimmage, scrimmageKey } from "./scrimmage-types";
import type { RouteKind, SkatingRead } from "./study-skating";
import type { HoneData, Recap } from "./view";

type Viewer = { data: HoneData; staff: boolean };
export type SkatingExample = {
  session: Scrimmage;
  route: SkatingRead;
  fromChange: number;
};

export const skatingCues = {
  inside: {
    title: "From the boards to the middle",
    label: "Cut inside",
    movement: "moved off the boards toward the middle",
    question:
      "As you leave the wall, is the lane open for a pass or is a teammate already there?",
    next: "Check over your inside shoulder before you cut. If the lane is open, show your blade early. If it’s crowded, stay wide.",
    drill: 2,
  },
  wide: {
    title: "Creating width",
    label: "Moved wide",
    movement: "moved from the middle out toward the boards",
    question:
      "As you move wide, can you still see the puck carrier past the nearest defender?",
    next: "Leave a stick length between you and the boards. Turn your chest toward the puck so you can take a pass in stride.",
    drill: 4,
  },
  through: {
    title: "Through the neutral zone",
    label: "Blue line to blue line",
    movement: "skated through the neutral zone from one blue line to the other",
    question:
      "Pause at the red line. Where is the closest teammate and which lane is still open?",
    next: "Look across the ice before the red line. On the rush, take a different lane from the puck carrier and time your entry behind the puck.",
    drill: 0,
  },
} satisfies Record<
  RouteKind,
  {
    title: string;
    label: string;
    movement: string;
    question: string;
    next: string;
    drill: number;
  }
>;

export function linkedSession(viewer: Viewer, recap: Recap) {
  if (!viewer.staff) return personalSession(viewer, recap);
  if (!recap.personId || recap.role !== "skater") return;
  return viewer.data.scrimmages?.sessions.find(
    (s) =>
      scrimmageKey(s.date) === recap.gameId &&
      s.startsAt === recap.startsAt &&
      s.links?.some(
        (link) =>
          !link.withheld &&
          link.personId === recap.personId &&
          link.number === recap.number,
      ) &&
      s.skaters.some((p) => p.number === recap.number),
  );
}

export function reviewColor(viewer: Viewer, session: Scrimmage, recap: Recap) {
  return viewer.staff
    ? session.links?.find(
        (l) =>
          !l.withheld &&
          l.personId === recap.personId &&
          l.number === recap.number,
      )?.sweater?.color
    : session.myNumber === recap.number
      ? session.myColor
      : undefined;
}

// Re-resolve the player, dated sweater and reported interval from the current
// response. A selected jersey in the chart is never a personal assignment.
export function skatingExamples(
  viewer: Viewer,
  recap: Recap,
): SkatingExample[] {
  const session = linkedSession(viewer, recap);
  if (!session?.routes?.length) return [];
  const number = recap.number;
  const color = reviewColor(viewer, session, recap);
  const skater = session.skaters.find((s) => s.number === number);
  if (!validColor(color) || !skater) return [];
  const seen = new Set<string>();
  return session.routes
    .flatMap((route) => {
      if (
        route.number !== number ||
        route.color !== color ||
        !Object.hasOwn(skatingCues, route.move)
      )
        return [];
      const i = route.shift - 1;
      const start = skater.shiftStarts[i],
        length = skater.shiftSeconds[i];
      const id = `${route.shift}/${route.move}`;
      if (
        start === undefined ||
        !length ||
        !(
          start <= route.at &&
          route.at < route.end &&
          route.end < start + length
        ) ||
        seen.has(id)
      )
        return [];
      seen.add(id);
      return [{ session, route, fromChange: route.end - start }];
    })
    .sort((a, b) => a.route.at - b.route.at);
}

export function skatingReview(viewer: Viewer, rows: Recap[]) {
  const person = rows[0]?.personId;
  const seen = new Set<string>();
  const examples = [...rows]
    .sort((a, b) => b.startsAt - a.startsAt)
    .flatMap((r) => {
      if (!person || r.personId !== person || seen.has(r.gameId)) return [];
      const film = skatingExamples(viewer, r);
      if (film.length) seen.add(r.gameId);
      return film;
    });
  if (!examples.length) return;
  // Rank a repeat across recordings ahead of several cuts in one game.
  const groups = (Object.keys(skatingCues) as RouteKind[])
    .map((move) => {
      const matches = examples.filter((e) => e.route.move === move);
      const dates = new Set(matches.map((e) => e.session.date)).size;
      return { move, matches, dates };
    })
    .sort(
      (a, b) =>
        b.dates - a.dates ||
        b.matches.length - a.matches.length ||
        (a.matches[0]?.route.at ?? Infinity) -
          (b.matches[0]?.route.at ?? Infinity),
    );
  const patterns = groups.flatMap(({ move, matches, dates }) => {
    const first = matches[0];
    return first ? [pattern(move, matches, first, dates, rows.length)] : [];
  });
  const lead = patterns[0];
  if (lead) return { ...lead, patterns, examples };
}

function pattern(
  move: RouteKind,
  matches: SkatingExample[],
  first: SkatingExample,
  dates: number,
  total: number,
) {
  const cue = skatingCues[move];
  const day = monthDay(first.session.startsAt, Date.now() / 1000);
  const scope =
    dates > 1 ? ` across ${dates} scrimmages` : total > 1 ? ` on ${day}` : "";
  const early = matches.filter(
    (e) => e.session === first.session && e.fromChange <= 10,
  );
  const skater = first.session.skaters.find(
    (s) => s.number === first.route.number,
  );
  const every = early.length > 1 && early.length === skater?.shifts;
  const all = early.length === 2 ? "both shifts" : `all ${early.length} shifts`;
  const about = skater?.estimatedEdges ? "about " : "";
  const summary =
    matches.length === 1
      ? `On shift ${first.route.shift}${scope}, you ${cue.movement} at ${filmClock(Math.floor(first.route.at))}.`
      : every && dates === 1
        ? `On ${all}${scope}, you ${cue.movement} within ${about}10 seconds of stepping on the ice.`
        : `You ${cue.movement} on ${counted(matches.length, "shift")}${scope}.`;
  const timing =
    every && dates > 1
      ? `On ${day}, you did it within ${about}10 seconds on ${all}.`
      : "";
  return {
    move,
    cue,
    summary: [summary, timing].filter(Boolean).join(" "),
    matches,
    first,
  };
}
