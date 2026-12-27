import { useCallback, useEffect, useRef, useState } from "react";

const minute = 60_000;
/** Water between two drills, until somebody adds to it or goes on. */
export const REST = minute;
/** A clock that reached zero longer ago than this was not watched. */
const MISSED = 5_000;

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
  /** Its time passed with nobody watching, so it does not count as done. */
  missed?: boolean;
  /** When it last ran, for a clock that is held. */
  stood?: number;
  /** The drills behind it that were skated, by their place in the session. */
  did?: number[];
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

export const leftOf = ({ left, total, end }: Run, now: number) =>
  end === undefined ? left : Math.min(total, Math.max(0, end - now));

export const hold = (run: Run, now: number): Run =>
  run.end === undefined
    ? run
    : { ...run, left: leftOf(run, now), end: undefined, stood: now };

export const resume = (run: Run, now: number): Run =>
  run.end !== undefined || !run.left
    ? run
    : { ...run, end: now + run.left, stood: undefined };

/** What was skated so far. The drill on the ice counts once half its time has
 * run, or when the person says so by going on from its end. */
export function skated(run: Run, left: number, sure = false): number[] {
  const { step, rest, total, missed, did = [] } = run;
  const counts = !rest && (sure || (!missed && left * 2 <= total));
  return counts && !did.includes(step)
    ? [...did, step].sort((a, b) => a - b)
    : did;
}

/** One more minute. A clock on zero runs again, a held one stays held. */
export function more(run: Run, now: number): Run {
  const before = leftOf(run, now);
  const left = before + minute;
  return {
    ...run,
    missed: false,
    total: run.total + minute,
    left,
    end: run.end !== undefined || !before ? now + left : undefined,
  };
}

/** On zero a drill leads to water and water to its drill. The last drill waits
 * for the press that ends the session. */
export function turn(run: Run, minutes: readonly number[], now: number): Run {
  if (run.end === undefined || leftOf(run, now)) return run;
  const { step, rest, did } = run;
  if (rest) return { ...skate(step, minutes[step] ?? 0, now), did };
  if (step + 1 < minutes.length)
    return { ...count(step + 1, true, REST, now), did: skated(run, 0) };
  return { ...run, left: 0, end: undefined, stood: run.end };
}

/** The clock as it is found. A turn somebody saw is taken; after a longer
 * sleep the session stands at the drill where it was left. */
export function settle(run: Run, minutes: readonly number[], now: number): Run {
  if (run.end === undefined) return run;
  // A clock set back never leaves more than the drill had.
  if (run.end - now > run.total) return { ...run, end: now + run.total };
  if (run.end > now) return run;
  if (now - run.end <= MISSED) return turn(run, minutes, run.end);
  const stood = run.end;
  if (!run.rest)
    return { ...run, left: 0, end: undefined, stood, missed: true };
  const due = skate(run.step, minutes[run.step] ?? 0, now);
  return { ...due, end: undefined, stood, did: run.did };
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
      if (document.hidden) return;
      const at = Date.now();
      setNow(at);
      if (at >= end && at - end <= MISSED) latest.current.onZero();
      setRun((run) => settle(run, latest.current.minutes, at));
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
export function useAwake(on = true) {
  useEffect(() => {
    if (!on) return;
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
  }, [on]);
}
