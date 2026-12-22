import { useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { offlineOf } from "./attached";

export type SignalState = {
  /** False after a failed or slow request, true after the next answer. */
  on: boolean;
  /** When what is on the screen was saved, in epoch ms: the oldest of the reads in view. Undefined while everything is fresh. */
  savedAt?: number;
  /** Answers that wait in the queue. */
  waiting: number;
};

export function createSignal() {
  let state: SignalState = { on: true, waiting: 0 };
  let heard = 0;
  const queues = new Map<string, number>();
  const listeners = new Set<() => void>();
  function change(next: Partial<SignalState>) {
    const merged = { ...state, ...next };
    if (
      merged.on === state.on &&
      merged.savedAt === state.savedAt &&
      merged.waiting === state.waiting
    )
      return;
    state = merged;
    for (const listener of listeners) listener();
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: () => state,
    /** How many answers have arrived. */
    heard: () => heard,
    answered() {
      heard++;
      change({ on: true });
    },
    lost: () => change({ on: false }),
    showing: (savedAt: number | undefined) => change({ savedAt }),
    /** How many changes wait in one queue. */
    waiting(queue: string, count: number) {
      queues.set(queue, count);
      change({ waiting: [...queues.values()].reduce((a, b) => a + b, 0) });
    },
    /** Nobody is signed in: nothing of theirs is counted. */
    forget() {
      queues.clear();
      change({ waiting: 0, savedAt: undefined });
    },
  };
}
export type Signal = ReturnType<typeof createSignal>;

export function useSignal(): SignalState & {
  /** Asks again for what is on the screen. True when the network answered. */
  retry(): Promise<boolean>;
} {
  const offline = offlineOf(useQueryClient());
  if (!offline) throw new Error("This query client has no signal.");
  const { signal, retry } = offline;
  const state = useSyncExternalStore(signal.subscribe, signal.get, signal.get);
  return { ...state, retry };
}
