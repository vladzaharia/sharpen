import { counted } from "../../copy";
import { monthDay } from "../../core/game-clock";
import { playLesson } from "./lessons";
import type {
  Position,
  Scene,
  ShiftObservation,
  TeamObservation,
} from "./observations";
import { validColor } from "./replay-print";
import { reportedShift, type Scrimmage } from "./scrimmage-types";
import { linkedSession, reviewColor } from "./skating-review";
import type { HoneData, Recap } from "./view";

type Cue = {
  title: string;
  cue: string;
  drill: number;
  count: number;
  rep: string;
};
type Viewer = { data: HoneData; staff: boolean };
export type SpacingExample = { session: Scrimmage; route: ShiftObservation };
export type ObservationExample = {
  session: Scrimmage;
  note: TeamObservation;
  shift?: number;
};

// Keep observations distinct from scored decisions. We can see two paths
// without knowing possession, attack direction, a player's intent or a result.
export const spacingCues = {
  wall: {
    title: "Pressure at the boards",
    cue: "Check over your inside shoulder before you get to the wall. Where could a teammate offer a short pass?",
    drill: 3,
    count: 2,
    rep: "Look inside before the turn. Leave room for your hands between you and the boards.",
  },
  slot: {
    title: "Net-front coverage",
    cue: "Glance over your shoulder as the play moves behind the net. Can you see the nearby stick and the puck?",
    drill: 34,
    count: 2,
    rep: "Stay above the near post and keep your stick in the passing lane.",
  },
  race: {
    title: "Matching speed",
    cue: "Watch the gap at the next line. If you’re defending, match speed and keep the inside lane.",
    drill: 25,
    count: 2,
    rep: "Match your partner’s change of speed without crossing into their lane.",
  },
  wide: {
    title: "Separate lanes",
    cue: "Look across the ice before the blue line. Keep the width if you can still see a clear passing lane.",
    drill: 27,
    count: 3,
    rep: "Hold the outside lane until the puck crosses. Accelerate wide while the third skater trails.",
  },
  layers: {
    title: "High support",
    cue: "When a teammate goes to the net, look for space above the circles. A step sideways can take a defender’s stick out of the passing lane.",
    drill: 5,
    count: 2,
    rep: "Check over your shoulder before the gate. The second skater stops above the dots.",
  },
  close: {
    title: "Sharing a lane",
    cue: "If you’re both heading for the same space, call who goes first. The other skater can peel away and show a target.",
    drill: 24,
    count: 2,
    rep: "Move to a different lane as soon as the pass leaves your blade.",
  },
  trailer: {
    title: "Trailing the rush",
    cue: "As the first skater crosses the blue line, look for a lane just behind the play. Stay where they can see your stick.",
    drill: 0,
    count: 3,
    rep: "Read the puck carrier’s speed. Delay your crossing if they slow at the line.",
  },
  outlet: {
    title: "Inside support",
    cue: "When a teammate is on the wall, check the middle first. If the lane is clear, turn your blade toward them.",
    drill: 1,
    count: 3,
    rep: "Curl below the dot and show a flat blade as your partner turns.",
  },
  draw: {
    title: "Off the draw",
    cue: "Pick out your first lane before the puck drops. Check where the nearest winger moves as you leave the circle.",
    drill: 21,
    count: 1,
    rep: "Look down the lane before your first push. Take three quick strides.",
  },
  inside: {
    title: "Leaving the wall",
    cue: "Check the middle before turning away from the wall. If a teammate is already there, keep your width.",
    drill: 2,
    count: 2,
    rep: "Show a target before the pass and keep moving through the catch.",
  },
} satisfies Record<Scene, Cue>;

export function spacingLesson(kind: Scene) {
  return playLesson(spacingCues[kind]);
}

const movement: Record<Position, string> = {
  wall: "met an opponent along the boards",
  slot: "were close to an opponent in front of the net",
  race: "skated alongside an opponent through the same stretch of ice",
  wide: "moved up ice in a separate lane from a teammate",
  layers: "stayed high while a teammate was down by the net",
  close: "came within two stick lengths of a teammate",
  trailer: "followed a teammate through the middle of the rink",
  outlet: "lined up diagonally inside a teammate on the boards",
};

export function spacingSummary(examples: SpacingExample[], staff: boolean) {
  const first = examples[0];
  if (!first) return "";
  const days = new Set(examples.map((e) => e.session.date)).size;
  const shifts = new Set(
    examples.map((e) => `${e.session.date}.${e.route.shift}`),
  ).size;
  const scope = days > 1 ? ` across ${days} scrimmages` : "";
  const time = shifts > 1 ? ` on ${counted(shifts, "shift")}${scope}` : "";
  const action = movement[first.route.kind];
  return staff
    ? `The skater ${action.replace(/^were /, "was ")}${time}.`
    : `You ${action}${time}.`;
}

// Recheck current, dated authorization on every rendering, including after
// returning from a drill. A teammate's selection on the chart proves nothing.
export function spacingReview(viewer: Viewer, rows: Recap[]) {
  if (!viewer.data.hone || !viewer.data.plus) return;
  const person = rows[0]?.personId;
  if (!person) return;
  const seen = new Set<string>();
  const examples: SpacingExample[] = [];
  for (const r of [...rows].sort((a, b) => b.startsAt - a.startsAt)) {
    if (r.personId !== person || r.role !== "skater" || seen.has(r.gameId))
      continue;
    const session = linkedSession(viewer, r);
    if (!session?.positions?.length) continue;
    const color = reviewColor(viewer, session, r);
    if (!validColor(color)) continue;
    seen.add(r.gameId);
    for (const route of session.positions) {
      if (
        route.color !== color ||
        route.number !== r.number ||
        !Object.hasOwn(spacingCues, route.kind) ||
        !(
          route.at >= 0 &&
          route.at < route.end &&
          route.end < session.endsAt - session.startsAt
        ) ||
        reportedShift(session, r.number, route.at) !== route.shift ||
        reportedShift(session, r.number, route.end) !== route.shift
      )
        continue;
      examples.push({ session, route });
    }
  }
  const groups = new Map<Position, SpacingExample[]>();
  for (const example of examples) {
    const kind = example.route.kind;
    const group = groups.get(kind) ?? [];
    group.push(example);
    groups.set(kind, group);
  }
  const patterns = [...groups]
    .map(([kind, matches]) => ({
      kind,
      matches,
      dates: new Set(matches.map((e) => e.session.date)).size,
      shifts: new Set(matches.map((e) => `${e.session.date}.${e.route.shift}`))
        .size,
      summary: spacingSummary(matches, viewer.staff),
    }))
    .sort((a, b) => b.dates - a.dates || b.shifts - a.shifts);
  const lead = patterns[0];
  if (lead) return { lead, patterns, examples };
}

export function teamObservations(
  session: Scrimmage,
  number?: number,
): ObservationExample[] {
  return (session.observations ?? []).flatMap((note) => {
    if (
      !Object.hasOwn(spacingCues, note.kind) ||
      !(note.at >= 0 && note.at < session.endsAt - session.startsAt)
    )
      return [];
    const shift =
      number !== undefined
        ? reportedShift(session, number, note.at)
        : undefined;
    return number === undefined || shift !== undefined
      ? [{ session, note, shift }]
      : [];
  });
}

export function teamPattern(sessions: Scrimmage[]) {
  const byKind = new Map<Scene, ObservationExample[]>();
  for (const s of [...sessions].sort((a, b) => b.startsAt - a.startsAt)) {
    for (const example of teamObservations(s)) {
      const group = byKind.get(example.note.kind) ?? [];
      if (!group.some((e) => e.session.date === s.date)) group.push(example);
      byKind.set(example.note.kind, group);
    }
  }
  const best = [...byKind.values()].sort((a, b) => b.length - a.length)[0];
  const first = best?.[0],
    last = best?.at(-1);
  if (!first || !last || !best || best.length < 2) return;
  return {
    first,
    last,
    dates: best.length,
    range: [last, first]
      .map((e) => monthDay(e.session.startsAt, Date.now() / 1000))
      .join(" – "),
  };
}
