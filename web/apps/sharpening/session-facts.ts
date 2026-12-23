import { clock, gameDateTime } from "../../../src/core/game-clock";
import {
  cancellable,
  matchesSessionEdit,
  sessionEditBase,
  sessionStatus,
  workEndsAt,
} from "../../../src/session-state";
import type { Dashboard } from "../../client";
import type { Session, SessionChange } from "./session-status";

type Booking = Session["reservations"][number];
export type Peg = { slot: number; startsAt: number; booking?: Booking };

const done = (booking: Booking) => Boolean(booking.completed_at);
export const toGo = (session: Session) =>
  session.reservations.filter((booking) => !done(booking)).length;
export const sharpened = (session: Session) =>
  session.reservations.filter(
    (booking) => done(booking) && booking.outcome !== "not-sharpened",
  ).length;

/** The sessions still to work, soonest first, and those behind, latest first. */
export function split(sessions: Session[], now: number) {
  const ahead = sessions
    .filter((session) => workEndsAt(session) > now)
    .sort((a, b) => a.startsAt - b.startsAt);
  const past = sessions
    .filter((session) => workEndsAt(session) <= now)
    .sort((a, b) => b.startsAt - a.startsAt);
  return { ahead, past };
}

/** The first one with a pair still to do; with none, the first that is on. */
export function nextSession(ahead: Session[]) {
  const live = ahead.filter((session) => !session.cancelled);
  return live.find((session) => toGo(session) > 0) ?? live[0];
}

/** What the list beside the next one is called: an earlier one is not "after" it. */
export const laterHeading = (next: Session | undefined, listed: Session[]) =>
  next && listed.every((session) => session.startsAt >= next.startsAt)
    ? "After that"
    : "Coming up";

/** Every slot in order. A booking past the last slot keeps its place. */
export function pegs(session: Session): Peg[] {
  const last = Math.max(
    session.capacity,
    ...session.reservations.map((booking) => booking.slot + 1),
  );
  return Array.from({ length: last }, (_, slot) => ({
    slot,
    startsAt: session.startsAt + slot * (session.slotMinutes ?? 5) * 60,
    booking: session.reservations.find((booking) => booking.slot === slot),
  }));
}

/** The rings that the evening asks for, the most wanted first. */
export function wanted(session: Session) {
  const count = new Map<string, number>();
  for (const booking of session.reservations)
    if (booking.outcome !== "not-sharpened" && booking.hollow_id)
      count.set(booking.hollow_id, (count.get(booking.hollow_id) ?? 0) + 1);
  return [...count]
    .map(([id, pairs]) => ({ id, pairs }))
    .sort((a, b) => b.pairs - a.pairs);
}

export function dayWord(seconds: number, now: number, zone: string) {
  const start = gameDateTime(seconds, zone);
  const today = gameDateTime(now, zone).toPlainDate();
  const days = today.until(start.toPlainDate()).days;
  if (days === 0) return start.hour >= 17 ? "Tonight" : "Today";
  if (days === 1) return "Tomorrow";
  return dayName(seconds, now, zone);
}

/** "Sat Dec 19", with the year when it is another one. */
export function dayName(seconds: number, now: number, zone: string) {
  const start = gameDateTime(seconds, zone);
  const words = start
    .toLocaleString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    })
    .replace(",", "");
  return start.year === gameDateTime(now, zone).year
    ? words
    : `${words} ${start.year}`;
}

export function byMonth(sessions: Session[], now: number, zone: string) {
  const year = gameDateTime(now, zone).year;
  const groups: { name: string; sessions: Session[] }[] = [];
  for (const session of sessions) {
    const start = gameDateTime(session.startsAt, zone);
    const month = start.toLocaleString("en-US", { month: "long" });
    const name = start.year === year ? month : `${month} ${start.year}`;
    const last = groups.at(-1);
    if (last?.name === name) last.sessions.push(session);
    else groups.push({ name, sessions: [session] });
  }
  return groups;
}

export function matching(
  sessions: Session[],
  term: string,
  zone: string,
  channels: Dashboard["channels"],
) {
  const needle = term.trim().toLocaleLowerCase();
  if (!needle) return sessions;
  return sessions.filter((session) => {
    const start = gameDateTime(session.startsAt, zone);
    const channel = channels.find((item) => item.id === session.channelId);
    return [
      session.description,
      start.toLocaleString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      }),
      start.toLocaleString("en-US", { weekday: "long", month: "long" }),
      clock(session.startsAt, zone),
      start.year,
      channel ? `#${channel.name}` : "",
    ]
      .join(" ")
      .toLocaleLowerCase()
      .includes(needle);
  });
}

/** What a cancellation takes with it. */
export function cancels(
  session: Session,
  sessions: Session[],
  following: boolean,
  now: number,
) {
  const gone =
    following && session.seriesId
      ? sessions.filter(
          (item) =>
            item.seriesId === session.seriesId &&
            item.startsAt >= session.startsAt &&
            !item.cancelled &&
            sessionStatus(item, now) === "scheduled",
        )
      : [session];
  return {
    sessions: gone.length,
    bookings: gone.reduce(
      (sum, item) =>
        sum + item.reservations.filter((booking) => !done(booking)).length,
      0,
    ),
  };
}

/** Whether what somebody is about to change is no longer what they saw. */
export function changedSession(
  change: SessionChange | undefined,
  latest: Session | undefined,
  {
    channels,
    zone,
    now,
  }: { channels: Dashboard["channels"]; zone: string; now: number },
) {
  if (!change) return false;
  if (!latest || latest.cancelled) return true;
  if (change.kind === "cancel") {
    if (!cancellable(latest, now)) return true;
  } else if (sessionStatus(latest, now) !== "scheduled") return true;
  // The editor keeps explicit draft changes available for review.
  if (change.kind === "edit") return false;
  if (!matchesSessionEdit(sessionEditBase(change.session, zone), latest, zone))
    return true;
  return (
    change.kind === "channel" &&
    (Boolean(latest.messageId) ||
      !channels.some((choice) => choice.id !== latest.channelId))
  );
}
