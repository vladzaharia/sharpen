import { nativeClient } from "../../../src/core/native-client";
import {
  type Agenda,
  type Plan,
  type Snapshot,
  TEAM_WRAP_MS,
} from "../../../src/mobile/model";
import {
  driveKey,
  type Estimate,
  type Preferences,
  planned,
} from "../../../src/mobile/planner";
import type { Phone } from "./context";

const confirmedGame = (plan: Plan) =>
  plan.confirmed && (plan.kind === "game" || plan.kind === "practice");

const tripEnd = (plan: Plan) =>
  plan.final && (plan.back ?? plan.end) <= plan.end
    ? 0
    : Math.max(plan.end, plan.back ?? plan.end);

export function upcoming({ plans, at, expires }: Snapshot, gameDay = false) {
  return plans.filter(
    (p) =>
      p.kind !== "busy" &&
      !p.cancelled &&
      ((!p.final && p.end > at) ||
        (gameDay &&
          at < expires &&
          confirmedGame(p) &&
          !p.captain &&
          tripEnd(p) > at)),
  );
}

/** Legacy Rally builds can stop an existing trip, but can't start one. */
export function followLabel(
  phone: Pick<Phone, "supports" | "agenda">,
  plan: Plan,
) {
  if (
    phone.agenda?.app === "gameday" &&
    plan.captain &&
    phone.supports("teamFollow")
  )
    return "Follow team";
  return phone.supports("gameDay") || !plan.roll
    ? "Follow trip"
    : "Follow roll call";
}

/** A countdown-only client stops at puck drop. A game-day client follows
 * the actual trip, including the return from the rink. Rally also requires
 * a current leadership seat for this game. */
export function canFollow(
  plan: Plan,
  { at, expires }: Snapshot,
  phone: Pick<Phone, "supports" | "status" | "agenda">,
  platform = nativeClient(navigator.userAgent)?.platform,
) {
  if (!phone.supports("follow") || !confirmedGame(plan) || plan.cancelled)
    return false;
  if (
    phone.agenda?.app === "gameday" &&
    (!phone.supports("gameDay") || !plan.captain)
  )
    return false;
  if (phone.status?.following === plan.id) return true;
  const team = phone.agenda?.app === "gameday" && phone.supports("teamFollow");
  if (
    phone.agenda?.app === "gameday" &&
    (!team || plan.teamTask === "complete")
  )
    return false;
  const until = team
    ? plan.end + TEAM_WRAP_MS
    : phone.supports("gameDay")
      ? tripEnd(plan)
      : plan.start;
  return (
    at < expires &&
    at < until &&
    plan.start <= expires &&
    (platform !== "iOS" ||
      phone.supports("scheduleFollow") ||
      plan.start <= at + 8 * 3600_000)
  );
}

export function canEstimate(plan: Plan, now: number) {
  return (
    !plan.captain &&
    !!plan.place &&
    plan.arrive !== undefined &&
    plan.arrive > now
  );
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
