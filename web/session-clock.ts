import { useEffect, useState } from "react";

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
