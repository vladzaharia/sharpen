import { useEffect, useState } from "react";
import type { LastOf } from "./stage";

/** How long Next waits for training once Home is in: with a job on it, and with nothing else. */
export const TRAINING_WAIT_BUSY_MS = 1500;
export const TRAINING_WAIT_IDLE_MS = 4000;

/** Film or a drill, `null` for nothing, `undefined` while it is not known. */
export type Training = LastOf | null | undefined;

export type Reads = {
  /** `me` is in, or will not come. */
  person: boolean;
  /** Somebody the club does not know, or without a team: another page. */
  join: boolean;
  busy: boolean;
  training: Training;
};

export type Opening = {
  person: boolean;
  join: boolean;
  training: LastOf | null;
};

/** What the page is, once it can be told. */
export function opening(reads: Reads, waited: number): Opening | undefined {
  const { person, join, training } = reads;
  if (person && join) return { person, join, training: null };
  if (person && training !== undefined)
    return { person, join: false, training };
  const limit = reads.busy ? TRAINING_WAIT_BUSY_MS : TRAINING_WAIT_IDLE_MS;
  if (waited >= limit) return { person, join: false, training: null };
}

/** Film leads, and before there is film the drill does. */
export const trainingOf = (film: Training, drill: Training): Training =>
  film === undefined ? undefined : (film ?? drill);

/** Rings when each limit is up. */
export function waitForTraining(ring: (waited: number) => void) {
  const timers = [TRAINING_WAIT_BUSY_MS, TRAINING_WAIT_IDLE_MS].map((ms) =>
    setTimeout(ring, ms, ms),
  );
  return () => {
    for (const timer of timers) clearTimeout(timer);
  };
}

/** Whether a read has never ended. One that failed is asked again, and that must not take away
 * the page that was drawn without it. */
export const firstRead = (read: { isLoading: boolean; isFetched: boolean }) =>
  read.isLoading && !read.isFetched;

/** Whether a page with something to show has waited long enough for the rest of it. */
export function useWaited(ready: boolean) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(setWaited, TRAINING_WAIT_BUSY_MS, true);
    return () => clearTimeout(timer);
  }, [ready]);
  return waited;
}

/** Forgets what was drawn when the person comes back to the page, so that what came late is let
 * in without moving anything under a finger. The window's own focus is not it: that comes with
 * the press itself. */
export function useReturn(forget: (nothing: undefined) => void) {
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") forget(undefined);
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [forget]);
}

/** Decided once a visit: nothing that lands later changes what the page is. */
export function useOpening(reads: Reads) {
  const [waited, setWaited] = useState(0);
  const [made, setMade] = useState<Opening>();
  useEffect(() => waitForTraining(setWaited), []);
  const now = made ?? opening(reads, waited);
  if (!made && now) setMade(now);
  return now;
}

/** The job that was drawn, with the newest of it. Film that may no longer be seen leaves at once,
 * and film the person marked seen gives its place to the drill. */
export function drawnTraining(
  made: LastOf | null,
  film: Training,
  drill: Training,
  team: string | undefined,
  seen = false,
): LastOf | undefined {
  if (!made) return;
  if (made.job.kind === "film" && film === null && made.job.team === team)
    return (seen && drill) || undefined;
  return [film, drill].find((now) => now?.job.id === made.job.id) ?? made;
}
