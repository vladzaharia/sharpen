import { useEffect, useState } from "react";
import { WORK_GRACE_SECONDS, workEndsAt } from "../src/session-state";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { gameDay } from "./brand/clock";
import { clock } from "./team/format";

export function useSessionClock(
  sessions: { startsAt: number; endsAt?: number; cancelled?: boolean }[],
) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const update = () => setNow(Date.now() / 1000);
    const next = Math.min(
      ...sessions
        .map((s) => s.endsAt ?? s.startsAt)
        .filter((end, i) => !sessions[i]?.cancelled && end > now),
    );
    const timer = Number.isFinite(next)
      ? window.setTimeout(
          update,
          Math.min(2_147_483_647, Math.max(1, next * 1000 - Date.now())),
        )
      : undefined;
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [sessions, now]);
  return now;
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
  const time = (at: number) => clock(at, zone).replace(":00", "");
  const start = time(event.startsAt);
  const day = gameDay(event.startsAt, now, zone);
  if (!event.capacity || !event.slotMinutes) return `${day} · ${start}`;
  const end = time(workEndsAt(event) - WORK_GRACE_SECONDS);
  const from = start.slice(-2) === end.slice(-2) ? start.slice(0, -3) : start;
  return `${day} · ${from}–${end}`;
}
