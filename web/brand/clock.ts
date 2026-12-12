import { Temporal } from "@js-temporal/polyfill";
import { clock, dayLabel } from "../team/format";

export type GameState =
  | "scheduled"
  | "started"
  | "final"
  | "cancelled"
  | "postponed";

/** Deadlines and the caller's current server time are both epoch seconds.
 * Keep the last minute visible until the actual boundary. */
export function deadlineMinutes(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 60));
}

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && `${hours} h`, rest && `${rest} min`]
    .filter(Boolean)
    .join(" ");
}

export function gameDay(startsAt: number, now: number, timeZone: string) {
  const local = (seconds: number) =>
    Temporal.Instant.fromEpochMilliseconds(
      Math.floor(seconds * 1000),
    ).toZonedDateTimeISO(timeZone);
  const game = local(startsAt);
  const days = local(now).toPlainDate().until(game.toPlainDate()).days;
  if (days === 0) return game.hour >= 18 ? "Tonight" : "Today";
  if (days === 1) return "Tomorrow";
  return dayLabel(startsAt, timeZone);
}

export type GameTime = {
  startsAt: number | null;
  now: number;
  timeZone: string;
  state?: GameState;
};

/** A tick is a minute in the final hour. Outside it, show just the time
 * and, up to three hours before puck drop, the remaining duration. */
export function gameTime({
  startsAt,
  now,
  timeZone,
  state = "scheduled",
}: GameTime) {
  const scheduled = state === "scheduled";
  const calledOff = state === "postponed" || state === "cancelled";
  const started =
    state === "started" || (scheduled && startsAt !== null && now >= startsAt);
  const minutes =
    scheduled && startsAt !== null ? deadlineMinutes(startsAt, now) : 0;
  const day = startsAt === null ? null : dayLabel(startsAt, timeZone);
  const label =
    state === "cancelled"
      ? "Cancelled"
      : state === "postponed"
        ? "Postponed"
        : state === "final"
          ? "Final"
          : started
            ? "Started"
            : startsAt === null
              ? "Time to be set"
              : gameDay(startsAt, now, timeZone);
  return {
    label,
    time:
      startsAt === null || state === "final" ? null : clock(startsAt, timeZone),
    struck: calledOff,
    detail:
      !scheduled || started
        ? day
        : minutes > 0 && minutes <= 180
          ? `In ${duration(minutes)}`
          : null,
    ticks: minutes > 0 && minutes <= 60 ? minutes : null,
  };
}
