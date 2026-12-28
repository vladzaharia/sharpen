import { loggedSheet } from "../../training/away/session";
import type { Position } from "../../training/platform";
import { previewDrill } from "../../training/practice";
import { drillsFor, nextStep, stepsFor } from "./next-step";
import { standingAt, suggested } from "./rivers";
import type { Place, Step } from "./steps";
import type { HoneData } from "./view";

/** Where the player stands in the lineup, for their own list of steps. */
export function stepPlace(
  { next, last }: Pick<HoneData, "next" | "last">,
  role: Position,
): Place | undefined {
  if (role === "goalie") return "goalie";
  for (const game of [next, last]) {
    const spot = game && (game.unit.find((u) => u.self)?.position ?? game.spot);
    if (!spot || /goal/i.test(spot)) continue;
    // A lineup's own words for a pair are "Left D" and "Right D".
    return /defen[sc]e|\bpair\b|\bD\b/i.test(spot) ? "defense" : "forward";
  }
  return;
}

const LINE: Record<Place, string> = {
  forward: "A good next step for forwards.",
  defense: "A good next step for defense.",
  goalie: "A good next step for goalies.",
};

/** The player's next step, with its drill as it opens. Every surface asks this. */
export function stepCard(
  data: Pick<
    HoneData,
    "next" | "last" | "now" | "timeZone" | "practice" | "rate"
  >,
  role: Position,
  kept?: { step: string; drill: string },
) {
  const { practice, rate, now, timeZone = "America/Los_Angeles" } = data;
  const place = stepPlace(data, role);
  const { at, focus } = standingAt(place, practice.goals?.[role]);
  const done = practice.steps ?? {};
  const next = suggested(at, done);
  // Every step is done and none is picked: there is no step to show.
  if (!focus && !next) return;
  const card = nextStep({
    place: at,
    // The focus, else the step the river goes on with.
    pick: (focus ?? next)?.id,
    kept,
    now,
    timeZone,
    last: rate?.last.drills,
    first: rate?.first.drills,
    order: rate?.order?.drills,
    practiced: practice.log,
    exercised: (practice.strength?.log ?? []).flatMap(
      (entry) =>
        loggedSheet(entry)?.lines.map(({ id }) => ({ at: entry.at, id })) ?? [],
    ),
  });
  const x = card && stepDrill(card.drill);
  if (!card || !x) return;
  return {
    ...card,
    why: card.step === focus ? card.why : null,
    x,
    /** The setup the drill opens with, as its address has it. */
    detail: `${x.selectedCount}${x.selectedGoalie ? "g" : "s"}`,
    line: card.step === focus ? "Your pick" : place ? LINE[place] : "",
    groups: stepGroups(at, card.step),
    suggested: next,
  };
}
export type StepCard = NonNullable<ReturnType<typeof stepCard>>;

/** A drill of a step, with the fewest people it takes. */
export const stepDrill = ({ i, people }: { i: number; people: number }) =>
  previewDrill(i, { count: people }) ?? previewDrill(i);

/** The steps of a place under their groups, in the order they come. */
export function stepGroups(place: Place, chosen?: Step) {
  const steps = stepsFor(place);
  if (chosen && !steps.some(({ id }) => id === chosen.id)) steps.push(chosen);
  const groups = new Map<string, Step[]>();
  for (const step of steps)
    groups.set(step.group, [...(groups.get(step.group) ?? []), step]);
  return [...groups].map(([name, steps]) => ({ name, steps }));
}

/** The drills of a step as they open, each one once. */
export const stepDrills = (step: Step) =>
  drillsFor(step).flatMap((drill) => {
    const x = stepDrill(drill);
    return x ? [{ i: drill.i, x }] : [];
  });

export type StepDrill = ReturnType<typeof stepDrills>[number];
