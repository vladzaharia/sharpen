import { useCallback, useEffect, useRef, useState } from "react";

const minute = 60_000;
/** Water between two drills, until somebody adds to it or goes on. */
export const REST = minute;

/** One drill, or the water before it, against the clock. It counts to a time
 * of day, so a phone that slept shows the right time when it wakes. */
export type Run = {
  /** The drill on the ice, or the one after the water. */
  step: number;
  rest: boolean;
  total: number;
  /** What was left when it was held. */
  left: number;
  /** When it reaches zero. Without it the clock is held. */
  end?: number;
};

const count = (step: number, rest: boolean, total: number, now: number) => ({
  step,
  rest,
  total,
  left: total,
  end: now + total,
});

export const skate = (step: number, minutes: number, now: number): Run =>
  count(step, false, minutes * minute, now);

export const leftOf = ({ left, end }: Run, now: number) =>
  end === undefined ? left : Math.max(0, end - now);

export const hold = (run: Run, now: number): Run =>
  run.end === undefined
    ? run
    : { ...run, left: leftOf(run, now), end: undefined };

export const resume = (run: Run, now: number): Run =>
  run.end !== undefined || !run.left ? run : { ...run, end: now + run.left };

/** One more minute. A clock on zero runs again, a held one stays held. */
export function more(run: Run, now: number): Run {
  const before = leftOf(run, now);
  const left = before + minute;
  return {
    ...run,
    total: run.total + minute,
    left,
    end: run.end !== undefined || !before ? now + left : undefined,
  };
}

/** On zero a drill leads to water and water to its drill. The last drill waits
 * for the press that ends the session. */
export function turn(run: Run, minutes: readonly number[], now: number): Run {
  if (run.end === undefined || leftOf(run, now)) return run;
  const { step, rest } = run;
  if (rest) return skate(step, minutes[step] ?? 0, now);
  if (step + 1 < minutes.length) return count(step + 1, true, REST, now);
  return { ...run, left: 0, end: undefined };
}

/** Every turn the clock took while nobody looked, each at its own time, and
 * when it came to stand if it did. */
export function catchUp(run: Run, minutes: readonly number[], now: number) {
  let stood: number | undefined;
  while (run.end !== undefined && run.end <= now) {
    stood = run.end;
    run = turn(run, minutes, stood);
  }
  return { run, stood: run.end === undefined ? stood : undefined };
}

/** The clock of a session. It starts by itself: Start was pressed before. While
 * `asked` it stands, and goes on after the answer if it ran. */
export function useRun(
  minutes: readonly number[],
  asked: boolean,
  onZero: () => void,
  kept?: Run,
) {
  const [now, setNow] = useState(() => Date.now());
  const [run, setRun] = useState(() => kept ?? skate(0, minutes[0] ?? 0, now));
  const latest = useRef({ minutes, onZero });
  const ran = useRef(false);
  useEffect(() => {
    latest.current = { minutes, onZero };
  });
  const change = useCallback((next: (run: Run, now: number) => Run) => {
    const at = Date.now();
    setNow(at);
    setRun((run) => next(run, at));
  }, []);

  useEffect(() => {
    if (!asked) return;
    change((run, at) => {
      ran.current = run.end !== undefined;
      return hold(run, at);
    });
    return () => {
      if (ran.current) change(resume);
    };
  }, [asked, change]);

  const { end } = run;
  useEffect(() => {
    if (end === undefined) return;
    const tick = () => {
      const at = Date.now();
      setNow(at);
      if (at < end) return;
      latest.current.onZero();
      setRun((run) => catchUp(run, latest.current.minutes, at).run);
    };
    const timer = window.setInterval(tick, 250);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [end]);

  return { run, left: leftOf(run, now), change };
}

/** Keeps the screen lit while a session is on it. Where a phone refuses, its
 * own timeout counts. */
export function useAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let over = false;
    const ask = async () => {
      if (document.hidden || !navigator.wakeLock) return;
      try {
        const held = await navigator.wakeLock.request("screen");
        if (over) await held.release();
        else lock = held;
      } catch {
        // A phone on low power refuses.
      }
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release().catch(() => undefined);
    };
  }, []);
}
