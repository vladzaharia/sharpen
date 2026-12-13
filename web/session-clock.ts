import { useEffect, useState } from "react";
import { clock, gameDateTime, gameDay } from "../src/core/game-clock";
import { WORK_GRACE_SECONDS, workEndsAt } from "../src/session-state";
import { DEFAULT_TIMEZONE } from "../src/zones";

/** A rink's next calendar day can be 23 or 25 hours away. */
export function nextRinkDay(now: number, zone = DEFAULT_TIMEZONE) {
  return (
    gameDateTime(now, zone).add({ days: 1 }).startOfDay().epochMilliseconds /
    1000
  );
}

type Session = { startsAt: number; endsAt?: number; cancelled?: boolean };
export type ServerClock = { serverSeconds: number; receivedAtMs: number };

/** Stamp the read once. Later local cache edits must not restart a cooldown. */
export function withServerClock<T extends { now: number }>(data: T) {
  return {
    ...data,
    serverClock: { serverSeconds: data.now, receivedAtMs: Date.now() },
  };
}

export function sessionClockTime(
  sessions: Session[],
  localMs: number,
  zone = DEFAULT_TIMEZONE,
  sample?: ServerClock,
  tickMinutes = false,
) {
  const offset =
    sample && Number.isFinite(sample.serverSeconds)
      ? sample.serverSeconds * 1000 - sample.receivedAtMs
      : 0;
  // A read may have arrived since the component's last tick.
  const now =
    (Math.max(localMs, sample?.receivedAtMs ?? localMs) + offset) / 1000;
  const next = sessions.reduce(
    (next, session) => {
      if (session.cancelled) return next;
      if (session.startsAt > now) next = Math.min(next, session.startsAt);
      if (session.endsAt && session.endsAt > now)
        next = Math.min(next, session.endsAt);
      return next;
    },
    tickMinutes ? (Math.floor(now / 60) + 1) * 60 : nextRinkDay(now, zone),
  );
  return { now, wakeAtMs: next * 1000 - offset };
}

export function useSessionClock(
  sessions: Session[],
  zone = DEFAULT_TIMEZONE,
  sample?: ServerClock,
  tickMinutes = false,
) {
  const [localMs, setLocalMs] = useState(() => Date.now());
  const { now, wakeAtMs } = sessionClockTime(
    sessions,
    localMs,
    zone,
    sample,
    tickMinutes,
  );
  useEffect(() => {
    const update = () => setLocalMs(Date.now());
    const timer = window.setTimeout(update, Math.max(1, wakeAtMs - Date.now()));
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [wakeAtMs]);
  return now;
}

const sessionTime = (at: number, zone: string) =>
  clock(at, zone).replace(":00", "");

export const sessionZone = (seconds: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
    .formatToParts(seconds * 1000)
    .find((part) => part.type === "timeZoneName")?.value ?? timeZone;

/** Pair the calendar tile with the weekday and clock, without repeating the date. */
export function sessionStamp(seconds: number, zone = DEFAULT_TIMEZONE) {
  const date = gameDateTime(seconds, zone);
  return {
    month: date.toLocaleString("en-US", { month: "short" }),
    date: date.day,
    time: `${date.toLocaleString("en-US", { weekday: "short" })} · ${sessionTime(seconds, zone)} ${sessionZone(seconds, zone)}`,
  };
}

/** The service window excludes the additional time allowed for recording work. */
export function sessionWhen(
  event: {
    startsAt: number;
    capacity?: number;
    slotMinutes?: number;
    timeZone?: string;
  },
  now: number,
  zone = event.timeZone ?? DEFAULT_TIMEZONE,
) {
  const start = sessionTime(event.startsAt, zone);
  const day = gameDay(event.startsAt, now, zone);
  if (!event.capacity || !event.slotMinutes)
    return `${day} · ${start} ${sessionZone(event.startsAt, zone)}`;
  const end = sessionTime(workEndsAt(event) - WORK_GRACE_SECONDS, zone);
  const from = start.slice(-2) === end.slice(-2) ? start.slice(0, -3) : start;
  return `${day} · ${from}–${end}`;
}
