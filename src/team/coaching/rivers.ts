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

/** Whether something before the step is still to be done at this place. */
export function isAhead(id: string, place: Place, done: Done, list = stepList) {
  const here = byId(stepsFor(place, list));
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
  const steps = stepsFor(place, list);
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

/** A step that has left the list is forgotten. */
export function knownSteps(done: Done, list = stepList): Done {
  return Object.fromEntries(
    Object.entries(done).filter(([id]) => list.steps.some((s) => s.id === id)),
  );
}

type River = {
  goals?: PracticeState["goals"];
  steps?: PracticeState["steps"];
};

/** The player's focus and done steps after a change. Twice the same leaves
 * them as they were. `legacy` are the starting skill ids a focus may name. */
export function changeRiver(
  state: River,
  change: Extract<PracticeChange, { op: "goal" | "step" | "start" }>,
  now: number,
  legacy: readonly string[] = [],
  list = stepList,
): Required<River> {
  const { op, position, skill } = change;
  const goalie = position === "goalie";
  const place: Place = goalie
    ? "goalie"
    : change.place === "defense"
      ? "defense"
      : "forward";
  const steps = knownSteps(state.steps ?? {}, list);
  const goals = { ...state.goals };
  const step = namedStep(skill, goalie, list);
  const open = () => {
    if (step && isAhead(step.id, place, steps, list))
      throw new InputError("Finish the step before it first.");
  };
  const chosen = () => {
    if (step?.order[place] === undefined)
      throw new InputError("Choose a step.");
    return step.id;
  };
  if (op === "goal") {
    // Nothing goes back to the suggested step. Skills saved before there
    // were steps still count.
    if (skill && !legacy.includes(skill)) chosen();
    open();
    delete goals[position];
    if (skill) goals[position] = skill;
  } else if (op === "start") {
    const id = chosen();
    for (const up of before(id, place, steps, list)) steps[up] = now;
    goals[position] = id;
  } else {
    // Taking a step back works wherever the player lines up now.
    const id = change.done ? chosen() : step?.id;
    if (!id) throw new InputError("Choose a step.");
    if (!change.done) delete steps[id];
    else {
      open();
      steps[id] ??= now;
      if (namedStep(goals[position], goalie, list)?.id === id)
        delete goals[position];
    }
  }
  return { goals, steps };
}
