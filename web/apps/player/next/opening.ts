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
  /** This is Next whatever `me` says: a job waits, or Home names a team. */
  stride: boolean;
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
  if (waited >= limit && (person || reads.stride))
    return { person, join: false, training: null };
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

/** Decided once a visit: nothing that lands later changes what the page is. */
export function useOpening(reads: Reads) {
  const [waited, setWaited] = useState(0);
  const [made, setMade] = useState<Opening>();
  useEffect(() => waitForTraining(setWaited), []);
  const now = made ?? opening(reads, waited);
  if (!made && now) setMade(now);
  return now;
}

/** The job that was drawn, with the newest of it. Film that may no longer be seen leaves at once. */
export function drawnTraining(
  made: LastOf | null,
  film: Training,
  drill: Training,
  team: string | undefined,
): LastOf | undefined {
  if (!made) return;
  if (made.job.kind === "film" && film === null && made.job.team === team)
    return;
  return [film, drill].find((now) => now?.job.id === made.job.id) ?? made;
}
