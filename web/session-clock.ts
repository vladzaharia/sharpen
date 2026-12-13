import type { QueryFunctionContext } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useState } from "react";
import { clock, gameDateTime, gameDay } from "../src/core/game-clock";
import { WORK_GRACE_SECONDS, workEndsAt } from "../src/session-state";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { calendarDay } from "./apps/calendar/dates";
import {
  clockAfterRead,
  clockSource,
  type ServerClock,
  serverNowMs,
} from "./server-clock";

export { type ServerClock, serverNowMs, withServerClock } from "./server-clock";

type ClockRead = {
  now?: number;
  viewer?: { discordId?: string | null; personId?: string | null };
};

/** Prepare before a fetch. Only a previous read for this exact club, screen
 * and viewer may carry time forward through a delayed response. */
export function clockForRead({
  client,
  queryKey,
}: Pick<QueryFunctionContext, "client" | "queryKey">) {
  const sentAtMs = Date.now();
  return <T extends ClockRead>(data: T) => {
    const before = client.getQueryData<
      ClockRead & { serverClock?: ServerClock }
    >(queryKey);
    const sameViewer =
      before?.viewer?.discordId === data.viewer?.discordId &&
      before?.viewer?.personId === data.viewer?.personId;
    return {
      ...data,
      serverClock: clockAfterRead(
        data.now,
        sentAtMs,
        Date.now(),
        sameViewer ? before?.serverClock : undefined,
      ),
    };
  };
}

/** A rink's next calendar day can be 23 or 25 hours away. */
export function nextRinkDay(now: number, zone = DEFAULT_TIMEZONE) {
  return (
    gameDateTime(now, zone).add({ days: 1 }).startOfDay().epochMilliseconds /
    1000
  );
}

type Session = { startsAt: number; endsAt?: number; cancelled?: boolean };

export function sessionClockTime(
  sessions: Session[],
  localMs: number,
  zone = DEFAULT_TIMEZONE,
  sample?: ServerClock,
  tick: boolean | number = false,
) {
  const nowMs = serverNowMs(sample, localMs);
  const now = nowMs / 1000;
  // true wakes once a minute. A countdown may specify its cadence in seconds.
  const interval = typeof tick === "number" ? tick : 60;
  const next = sessions.reduce(
    (next, session) => {
      if (session.cancelled) return next;
      if (session.startsAt > now) next = Math.min(next, session.startsAt);
      if (session.endsAt && session.endsAt > now)
        next = Math.min(next, session.endsAt);
      return next;
    },
    tick ? (Math.floor(now / interval) + 1) * interval : nextRinkDay(now, zone),
  );
  // A new read can arrive between ticks. Count the wait from that receipt.
  const from = Math.max(localMs, sample?.receivedAtMs ?? localMs);
  return { now, wakeAtMs: from + next * 1000 - nowMs };
}

export function useSessionClock(
  sessions: Session[],
  zone = DEFAULT_TIMEZONE,
  sample?: ServerClock,
  tick: boolean | number = false,
) {
  const read = clockSource(sample);
  const [last, setLast] = useState(() => ({ read, at: read() }));
  // A profile can gain or lose a server sample while this page stays open.
  // Never compare a wall-clock timestamp with elapsed time since page load.
  const localMs = last.read === read ? last.at : read();
  // A phone may correct its clock backwards between two ticks. Don't let a
  // pre-correction local reading put an otherwise fresh game into the future.
  useLayoutEffect(() => {
    if (last.read !== read) setLast({ read, at: localMs });
    else if (sample && sample.receivedAtMs < localMs) {
      const current = read();
      if (current < localMs) setLast({ read, at: current });
    }
  }, [last.read, localMs, sample, read]);
  const { now, wakeAtMs } = sessionClockTime(
    sessions,
    localMs,
    zone,
    sample,
    tick,
  );
  useEffect(() => {
    const update = () => setLast({ read, at: read() });
    const timer = window.setTimeout(update, Math.max(1, wakeAtMs - read()));
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pageshow", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("pageshow", update);
    };
  }, [wakeAtMs, read]);
  return now;
}

/** Today's plain date in the club's zone, updated at its next midnight. */
export function useRinkDay(zone = DEFAULT_TIMEZONE, sample?: ServerClock) {
  const now = useSessionClock([], zone, sample);
  return calendarDay(now, zone);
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
