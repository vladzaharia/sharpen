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

export function useSessionClock(
  sessions: { startsAt: number; endsAt?: number; cancelled?: boolean }[],
  zone = DEFAULT_TIMEZONE,
) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  const next = sessions.reduce(
    (next, session) => {
      if (session.cancelled) return next;
      if (session.startsAt > now) next = Math.min(next, session.startsAt);
      if (session.endsAt && session.endsAt > now)
        next = Math.min(next, session.endsAt);
      return next;
    },
    nextRinkDay(now, zone),
  );
  useEffect(() => {
    const update = () => setNow(Date.now() / 1000);
    const timer = window.setTimeout(
      update,
      Math.max(1, next * 1000 - Date.now()),
    );
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [next]);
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
