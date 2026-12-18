import type { Agenda, Plan, Snapshot } from "../../../src/mobile/model";
import {
  driveKey,
  type Estimate,
  type Preferences,
  planned,
} from "../../../src/mobile/planner";

export function upcoming({ plans, at }: Snapshot) {
  return plans.filter((p) => p.kind !== "busy" && !p.cancelled && p.end > at);
}

export function canEstimate(plan: Plan, now: number) {
  return !!plan.place && plan.arrive !== undefined && plan.arrive > now;
}

/** Prefer a confirmed trip, including over its linked skate drop-off. */
export function firstTrip(options: Plan[]) {
  return (
    options.find((p) => p.confirmed && p.arrive !== undefined) ??
    options.find((p) => p.confirmed) ??
    options[0]
  );
}

export const savedDrive = (settings: Preferences, plan: Plan) =>
  settings.drives?.find((item) => item.id === driveKey(plan));

/** Run the same planner that saves the trip, including linked skate drop-offs.
 * Skip unrelated plans and private calendar blocks while typing. */
export function previewTrip(agenda: Agenda, settings: Preferences, plan: Plan) {
  const entries = agenda.entries.filter(
    (e) => e.plan.id === plan.id || e.plan.kind === "sharpening",
  );
  return planned(
    { ...agenda, entries },
    { ...settings, protect: false },
  ).plans.find((p) => p.id === plan.id);
}

export function withDrive(
  settings: Preferences,
  plan: Plan,
  change?: Omit<Estimate, "id">,
): Preferences {
  const id = driveKey(plan);
  const others = settings.drives?.filter((item) => item.id !== id) ?? [];
  return {
    ...settings,
    drives: change ? [{ id, ...change }, ...others.slice(0, 15)] : others,
  };
}
