/** Skill development as rivers: streams of steps that build on each other. A
 * step is done when its player says so, and nothing else marks it. Web and
 * Discord ask these; nothing here reads or writes. */
import { InputError } from "../../errors";
import { stepsFor } from "./next-step";
import type { PracticeChange, PracticeState } from "./practice-api";
import { type Place, type Step, stepList } from "./steps";

/** Step id to the Unix second the player marked it done. */
export type Done = Partial<Record<string, number>>;
export type StepState = "done" | "open" | "ahead";
export type RiverStep = {
  step: Step;
  state: StepState;
  focus: boolean;
  /** The steps of this place that build on it. */
  opens: string[];
  /** How far down its own stream it is. A stream's first step is 0. */
  depth: number;
};
export type Stream = {
  id: string;
  name: string;
  steps: RiverStep[];
  done: number;
  /** The first open step that is not done. */
  next?: Step;
};

const isDone = (done: Done, id: string) => done[id] !== undefined;

// A step this place does not have counts as done for the steps behind it.
function waiting(step: Step, here: Map<string, Step>, done: Done) {
  return (step.after ?? []).filter((id) => here.has(id) && !isDone(done, id));
}

const byId = (steps: readonly Step[]) => new Map(steps.map((s) => [s.id, s]));

function stateOf(step: Step, here: Map<string, Step>, done: Done): StepState {
  if (isDone(done, step.id)) return "done";
  return waiting(step, here, done).length ? "ahead" : "open";
}

/** A skater's step that their own spot lacks is taken at the other one. */
function placeOf(id: string, place: Place, list: typeof stepList): Place {
  const order = list.steps.find((s) => s.id === id)?.order;
  if (place === "goalie" || !order || order[place] !== undefined) return place;
  return place === "forward" ? "defense" : "forward";
}

/** Whether something before the step is still to be done at this place. */
export function isAhead(id: string, place: Place, done: Done, list = stepList) {
  const here = byId(stepsFor(placeOf(id, place, list), list));
  const step = here.get(id);
  return !!step && stateOf(step, here, done) === "ahead";
}

/** The streams of a place, in its order. */
function streamsFor(place: Place, list = stepList) {
  const steps = stepsFor(place, list);
  return list.streams
    .flatMap((stream) => {
      const at = stream.order[place];
      const own = steps.filter((s) => s.stream === stream.id);
      return at === undefined || !own.length ? [] : [{ stream, at, own }];
    })
    .sort((a, b) => a.at - b.at);
}

export function rivers(
  place: Place,
  done: Done,
  focus?: string,
  list = stepList,
): Stream[] {
  const steps = stepsFor(place, list);
  const here = byId(steps);
  return streamsFor(place, list).map(({ stream, own }) => {
    // The steps come after what they build on, so one pass gives each its depth.
    const depth = new Map<string, number>();
    for (const step of own)
      depth.set(
        step.id,
        Math.max(-1, ...(step.after ?? []).map((id) => depth.get(id) ?? -1)) +
          1,
      );
    const rows = own.map((step) => ({
      step,
      state: stateOf(step, here, done),
      focus: step.id === focus,
      opens: steps.filter((s) => s.after?.includes(step.id)).map((s) => s.id),
      depth: depth.get(step.id) ?? 0,
    }));
    const next = rows.find((r) => r.state === "open")?.step;
    return {
      id: stream.id,
      name: stream.name,
      steps: rows,
      done: rows.filter((r) => r.state === "done").length,
      ...(next && { next }),
    };
  });
}

/** Everything a step builds on that is not done yet, in the place's order. */
export function before(
  id: string,
  place: Place,
  done: Done,
  list = stepList,
): string[] {
  const steps = stepsFor(placeOf(id, place, list), list);
  const here = byId(steps);
  const seen = new Set<string>();
  const walk = (at: string) => {
    for (const up of here.get(at)?.after ?? [])
      if (here.has(up) && !seen.has(up)) {
        seen.add(up);
        walk(up);
      }
  };
  walk(id);
  return steps
    .filter((s) => seen.has(s.id) && !isDone(done, s.id))
    .map((s) => s.id);
}

/** The steps that building on this one has opened. */
export function opened(
  id: string,
  place: Place,
  done: Done,
  list = stepList,
): Step[] {
  const steps = stepsFor(place, list);
  const here = byId(steps);
  return steps.filter(
    (s) => s.after?.includes(id) && stateOf(s, here, done) === "open",
  );
}

/** The step to go on with: the first one the step done last has opened, else
 * one in its stream, else in the first stream that has one. */
export function suggested(
  place: Place,
  done: Done,
  list = stepList,
): Step | undefined {
  const streams = rivers(place, done, undefined, list);
  let last: { stream: Stream; id: string; at: number } | undefined;
  for (const stream of streams)
    for (const { step } of stream.steps) {
      const at = done[step.id];
      if (at !== undefined && at >= (last?.at ?? 0))
        last = { stream, id: step.id, at };
    }
  return (
    (last && opened(last.id, place, done, list)[0]) ??
    last?.stream.next ??
    streams.find((s) => s.next)?.next
  );
}

/** The step a saved focus or a change names, for a skater or a goalie. A
 * starting skill id saved earlier names the step that took it over. */
export function namedStep(
  id: string | undefined,
  goalie: boolean,
  list = stepList,
) {
  return id
    ? list.steps.find(
        (s) =>
          (s.id === id || s.was === id) &&
          (s.order.goalie !== undefined) === goalie,
      )
    : undefined;
}

/** The one skater place a step is for, if it is for one only. */
function onlyAt(step?: Step): Place | undefined {
  if (!step) return;
  const at = (["forward", "defense"] as const).filter(
    (place) => step.order[place] !== undefined,
  );
  return at.length === 1 ? at[0] : undefined;
}

/** Where a player stands for their steps, and the focus that shows there.
 * `place` is what the lineup or the player says. A focus that place lacks
 * stays saved and waits for them to be back. With no place known, a skater is
 * where their focus puts them, else where the newest done step of one skater
 * place does, else with the forwards. */
export function standingAt(
  place: Place | undefined,
  saved: string | undefined,
  done: Done = {},
  list = stepList,
): { at: Place; focus?: Step } {
  const named = namedStep(saved, place === "goalie", list);
  // Shared and goalie steps say nothing.
  const lately = () =>
    list.steps
      .filter((step) => done[step.id] !== undefined && onlyAt(step))
      .sort((a, b) => (done[b.id] ?? 0) - (done[a.id] ?? 0))
      .map(onlyAt)[0];
  const at = place ?? onlyAt(named) ?? lately() ?? "forward";
  return { at, ...(named?.order[at] !== undefined && { focus: named }) };
}

/** A step that has left the list is forgotten. */
export function knownSteps(done: Done, list = stepList): Done {
  return Object.fromEntries(
    Object.entries(done).filter(([id]) => list.steps.some((s) => s.id === id)),
  );
}

type River = {
  goals?: PracticeState["goals"];
  steps?: PracticeState["steps"];
  /** The focus that marking its step done cleared. */
  left?: PracticeState["goals"];
};

/** The player's focus and done steps after a change. Twice the same leaves
 * them as they were. `legacy` are the starting skill ids a focus may name. */
export function changeRiver(
  state: River,
  change: Extract<PracticeChange, { op: "goal" | "step" | "start" }>,
  now: number,
  legacy: readonly string[] = [],
  list = stepList,
): River & Required<Pick<River, "goals" | "steps">> {
  const { op, position, skill } = change;
  const goalie = position === "goalie";
  const lineup: Place = goalie
    ? "goalie"
    : change.place === "defense"
      ? "defense"
      : "forward";
  const steps = knownSteps(state.steps ?? {}, list);
  const goals = { ...state.goals };
  const left = { ...state.left };
  const step = namedStep(skill, goalie, list);
  const place = step ? placeOf(step.id, lineup, list) : lineup;
  const open = () => {
    if (step && isAhead(step.id, place, steps, list))
      throw new InputError("Finish the step before it first.");
  };
  const chosen = () => {
    if (!step) throw new InputError("Choose a step.");
    return step.id;
  };
  if (op === "goal") {
    // Nothing goes back to the suggested step. Skills saved before there
    // were steps still count.
    if (skill && !legacy.includes(skill)) chosen();
    open();
    delete goals[position];
    delete left[position];
    if (skill) goals[position] = skill;
  } else if (op === "start") {
    const id = chosen();
    for (const up of before(id, place, steps, list)) steps[up] = now;
    goals[position] = id;
    delete left[position];
  } else {
    const id = chosen();
    if (typeof change.done !== "boolean")
      throw new InputError("Choose a step.");
    const names = (saved?: string) => namedStep(saved, goalie, list)?.id === id;
    if (change.done) {
      open();
      steps[id] ??= now;
      if (names(goals[position])) {
        left[position] = goals[position];
        delete goals[position];
      }
    } else {
      delete steps[id];
      if (names(left[position])) {
        goals[position] ??= left[position];
        delete left[position];
      }
    }
  }
  return {
    goals,
    steps,
    left: Object.keys(left).length ? left : undefined,
  };
}
