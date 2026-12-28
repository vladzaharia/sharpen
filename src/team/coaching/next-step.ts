import { Temporal } from "@js-temporal/polyfill";
import { type ExerciseId, exercises } from "../../training/away/catalog";
import {
  catalogEntry,
  minimum,
  netReq,
  summaries,
} from "../../training/summary";
import { moved } from "./ratings-choice";
import { type Place, type Step, type StepLink, stepList } from "./steps";

export type NextStepInput = {
  /** Unknown for a skater without a lineup position: forwards' order. */
  place?: Place;
  /** A step id, or a starting skill id saved earlier. */
  pick?: string;
  /** A step and drill to stay on, whatever would be chosen now. */
  kept?: { step: string; drill: string };
  /** Unix seconds. */
  now: number;
  timeZone: string;
  /** The ice practice log. */
  practiced: readonly { at: number; drills: readonly number[] }[];
  /** Off-ice work, one row per exercise done. */
  exercised: readonly { at: number; id: ExerciseId }[];
  /** Left out, gear does not change the choice. */
  gear?: { net: boolean; equipment: readonly string[] };
  /** Drills this person rated, by id. */
  last?: readonly string[];
  first?: readonly string[];
  /** What the server's votes move one place. */
  order?: Partial<Record<string, -1 | 1>>;
};
export type NextStep = {
  step: Step;
  why: "Your pick" | null;
  drill: { i: number; id: string; people: number; done: boolean };
  exercise: { id: ExerciseId; done: boolean };
};

const drillIndex = new Map(summaries.map((_, i) => [catalogEntry(i).id, i]));
const orders = ["first", "next", "maintain"];

/** The steps of one place, in order. Captains plan practices from this. */
export function stepsFor(place: Place, list = stepList) {
  return list.steps
    .flatMap((step) => {
      const at = step.order[place];
      return at === undefined ? [] : [{ step, at }];
    })
    .sort((a, b) => a.at - b.at)
    .map(({ step }) => step);
}

export function drillsFor(step: Step) {
  return step.links.flatMap((link) => {
    const i = link.kind === "drill" ? drillIndex.get(link.id) : undefined;
    return i === undefined
      ? []
      : [{ i, id: link.id, people: minimum(i), order: link.order }];
  });
}

// A pick wins even outside the place's order, but a goalie's step is never a
// skater's, or the other way round.
function picked(pick: string, goalie: boolean, steps: readonly Step[]) {
  return steps.find(
    (s) =>
      (s.id === pick || s.was === pick) &&
      (s.order.goalie !== undefined) === goalie,
  );
}

/** Smallest keys first, compared left to right. Equal links keep list order. */
function best<T>(items: readonly T[], keys: (item: T) => number[]) {
  return items
    .map((item) => ({ item, key: keys(item) }))
    .sort((a, b) => {
      const n = a.key.findIndex((k, i) => k !== b.key[i]);
      return n < 0 ? 0 : (a.key[n] ?? 0) - (b.key[n] ?? 0);
    })[0]?.item;
}

/** One step, one drill and one exercise. Same input, same answer. */
export function nextStep(
  input: NextStepInput,
  list = stepList,
): NextStep | undefined {
  const place = input.place ?? "forward";
  const chosen = (id: string | undefined) =>
    id === undefined ? undefined : picked(id, place === "goalie", list.steps);
  const own = chosen(input.pick);
  const step = chosen(input.kept?.step) ?? own ?? stepsFor(place, list)[0];
  if (!step) return;

  const day = (at: number) =>
    Temporal.Instant.fromEpochMilliseconds(at * 1000)
      .toZonedDateTimeISO(input.timeZone)
      .toPlainDate()
      .toString();
  const today = day(input.now);
  const drillsAt = new Map<number, number>();
  for (const { at, drills } of input.practiced)
    for (const i of drills) drillsAt.set(i, Math.max(at, drillsAt.get(i) ?? 0));
  const movesAt = new Map<string, number>();
  for (const { at, id } of input.exercised)
    movesAt.set(id, Math.max(at, movesAt.get(id) ?? 0));
  const doneToday = (at: number) => at > 0 && day(at) === today;

  // Something done today stays on the card. Otherwise: not called "Not
  // useful", gear on hand, solo, the longest since it was done, a thumb up,
  // then the step's own order.
  const drills = drillsFor(step);
  const kept = drills.filter((d) => d.id === input.kept?.drill);
  // The step's own order, as the server's votes leave it.
  const ranked = moved(
    [...drills].sort(
      (a, b) => orders.indexOf(a.order) - orders.indexOf(b.order),
    ),
    (d) => d.id,
    input.order,
  );
  const drill = best(kept.length ? kept : drills, (d) => {
    const at = drillsAt.get(d.i) ?? 0;
    return [
      doneToday(at) ? 0 : 1,
      input.last?.includes(d.id) ? 1 : 0,
      input.gear && !input.gear.net && netReq(d.i) ? 1 : 0,
      d.people > 1 ? 1 : 0,
      at,
      input.first?.includes(d.id) ? 0 : 1,
      ranked.indexOf(d),
    ];
  });
  const exercise = best(
    step.links.filter(
      (l): l is StepLink & { kind: "exercise" } => l.kind === "exercise",
    ),
    (l) => {
      const at = movesAt.get(l.id) ?? 0;
      const gear = exercises.find((x) => x.id === l.id)?.equipment ?? "None";
      const has =
        !input.gear ||
        gear === "None" ||
        gear === "Wall" ||
        input.gear.equipment.includes(gear);
      return [doneToday(at) ? 0 : 1, has ? 0 : 1, at, orders.indexOf(l.order)];
    },
  );
  if (!drill || !exercise) return;
  return {
    step,
    why: own === step ? "Your pick" : null,
    drill: {
      i: drill.i,
      id: drill.id,
      people: drill.people,
      done: doneToday(drillsAt.get(drill.i) ?? 0),
    },
    exercise: {
      id: exercise.id,
      done: doneToday(movesAt.get(exercise.id) ?? 0),
    },
  };
}
