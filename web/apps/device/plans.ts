import { nativeClient } from "../../../src/core/native-client";
import { eventRinkGuide, rinkGuideFor } from "../../../src/core/rink-guides";
import {
  type Agenda,
  deviceKey,
  gameKey,
  type Plan,
  type Snapshot,
  shortText,
  TEAM_WRAP_MS,
} from "../../../src/mobile/model";
import {
  driveKey,
  type Estimate,
  type Preferences,
  planned,
} from "../../../src/mobile/planner";
import type { IceSession } from "../../../src/player/views";
import type { Phone } from "./context";

export function planGuide(plan: Pick<Plan, "place" | "kind">) {
  if (plan.kind === "busy") return;
  return plan.kind === "event"
    ? eventRinkGuide(plan.place)
    : rinkGuideFor(plan.place);
}

export type CalendarTarget =
  | { gameId: string; startsAt: number; endsAt: number }
  | { session: IceSession };

/** Calendar reads and device syncs finish independently. Only show an
 * accepted Stride trip for the same club, viewer, selection and time. */
export function calendarPlan(
  phone: Pick<
    Phone,
    "native" | "agenda" | "snapshot" | "checkedAt" | "failed" | "unavailable"
  >,
  guild: string,
  target: CalendarTarget,
) {
  const { agenda, snapshot } = phone;
  if (
    !phone.native ||
    phone.failed ||
    phone.unavailable ||
    !agenda ||
    agenda.app !== "player" ||
    !snapshot ||
    !guild ||
    agenda.guild !== guild ||
    snapshot.guild !== guild ||
    !agenda.scope ||
    snapshot.scope !== agenda.scope ||
    snapshot.at !== agenda.at ||
    phone.checkedAt !== snapshot.at ||
    snapshot.expires <= snapshot.at
  )
    return;

  const id =
    "gameId" in target
      ? gameKey(target.gameId)
      : `ice-${deviceKey(target.session.rinkId, target.session.key)}`;
  const { startsAt, endsAt } = "session" in target ? target.session : target;
  const plan = snapshot.plans.find((p) => p.id === id);
  if (
    !plan ||
    plan.final ||
    plan.cancelled ||
    plan.captain ||
    plan.start !== startsAt * 1000 ||
    plan.end !== endsAt * 1000 ||
    plan.start <= snapshot.at ||
    plan.leave === undefined ||
    plan.arrive === undefined
  )
    return;
  const entry = agenda.entries.find((e) => e.plan.id === id);
  if (
    !entry ||
    entry.returnOnly ||
    entry.declined ||
    entry.plan.kind !== plan.kind ||
    entry.plan.start !== plan.start ||
    entry.plan.end !== plan.end ||
    entry.plan.place !== plan.place
  )
    return;
  if ("session" in target) {
    const s = target.session;
    if (
      plan.kind !== "ice" ||
      !plan.confirmed ||
      !s.mine ||
      s.state === "started" ||
      entry.role !== (s.as ?? s.defaultAs) ||
      plan.place !==
        shortText([s.rinkName, s.surface].filter(Boolean).join(" · "), 500)
    )
      return;
  } else if (
    (plan.kind !== "game" && plan.kind !== "practice") ||
    entry.gameId !== target.gameId ||
    !entry.teamId ||
    plan.teamId !== deviceKey(guild, entry.teamId)
  )
    return;
  return plan;
}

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

/** The plan a settings page shows. A named trip is never exchanged for another one:
 *  gone from what is ahead it is `lost`, ahead with no drive left to time it is `missed`. */
export function namedPlan(ahead: Plan[], options: Plan[], selected?: string) {
  const lost = !!selected && !ahead.some((p) => p.id === selected);
  const missed = !!selected && !lost && !options.some((p) => p.id === selected);
  const plan =
    lost || missed
      ? undefined
      : (options.find((p) => p.id === selected) ?? firstTrip(options));
  return { lost, missed, plan };
}
