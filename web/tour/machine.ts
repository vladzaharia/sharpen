import type { TourDescriptor } from "../../src/core/tours";

/**
 * A running tour as data. `seeking` looks for the step's anchor; `showing` has the card up.
 * Pure, so every transition is tested without a page.
 */
export type TourState = {
  tour: TourDescriptor | null;
  index: number;
  phase: "idle" | "seeking" | "showing";
  /** The way the last move went, so a missing anchor is passed in the same direction. */
  dir: 1 | -1;
  /** Steps whose anchor never appeared. */
  skipped: readonly number[];
  /** A Modal, Sheet or ConfirmDialog that does not hold the anchor is open. */
  hidden: boolean;
  /** How the last tour ended. `quiet`: too few steps could be shown to count as seen. */
  outcome: "done" | "dismissed" | "quiet" | null;
};

export type TourAction =
  | { type: "start"; tour: TourDescriptor; at?: number }
  | { type: "found" }
  | { type: "missing" }
  | { type: "next" }
  | { type: "back" }
  /** A do step's anchor was used, or its Skip pressed. */
  | { type: "skip" }
  /** Esc or Close. */
  | { type: "close" }
  /** The tour's module went off, or the page went away: end without recording. */
  | { type: "stop" }
  | { type: "dialog"; open: boolean };

export const IDLE: TourState = {
  tour: null,
  index: 0,
  phase: "idle",
  dir: 1,
  skipped: [],
  hidden: false,
  outcome: null,
};

/** Fewer steps shown than this and the tour ends quietly. */
export const MIN_SHOWN = 2;

const end = (outcome: TourState["outcome"]): TourState => ({
  ...IDLE,
  outcome,
});
const count = (s: TourState) => s.tour?.steps.length ?? 0;
const reachable = (s: TourState) => count(s) - s.skipped.length;

/** The first step from `from` in direction `dir` that is not skipped, or -1. */
function nearest(s: TourState, from: number, dir: 1 | -1) {
  for (let i = from; i >= 0 && i < count(s); i += dir)
    if (!s.skipped.includes(i)) return i;
  return -1;
}

function forward(s: TourState): TourState {
  const i = nearest(s, s.index + 1, 1);
  if (i < 0) return end(reachable(s) < MIN_SHOWN ? "quiet" : "done");
  return { ...s, index: i, dir: 1, phase: "seeking" };
}

export function tourReducer(s: TourState, a: TourAction): TourState {
  if (a.type === "start") {
    if (!a.tour.steps.length) return end("quiet");
    const at = Math.min(Math.max(a.at ?? 0, 0), a.tour.steps.length - 1);
    return { ...IDLE, tour: a.tour, index: at, phase: "seeking" };
  }
  if (s.phase === "idle") return s;
  switch (a.type) {
    case "found":
      return s.phase === "seeking" ? { ...s, phase: "showing" } : s;
    case "missing": {
      if (s.phase !== "seeking") return s;
      const next = { ...s, skipped: [...s.skipped, s.index] };
      if (reachable(next) < MIN_SHOWN) return end("quiet");
      const ahead = nearest(next, s.index + s.dir, s.dir);
      // Backing into a missing first step carries on forward instead.
      const i = ahead >= 0 ? ahead : nearest(next, s.index + 1, 1);
      if (i < 0) return end("done");
      return { ...next, index: i, dir: ahead >= 0 ? s.dir : 1 };
    }
    case "next":
    case "skip":
      return s.phase === "showing" ? forward(s) : s;
    case "back": {
      if (s.phase !== "showing") return s;
      const i = nearest(s, s.index - 1, -1);
      return i < 0 ? s : { ...s, index: i, dir: -1, phase: "seeking" };
    }
    case "close":
      return end("dismissed");
    case "stop":
      return end("quiet");
    case "dialog":
      return s.hidden === a.open ? s : { ...s, hidden: a.open };
    default:
      return s;
  }
}

/** The step's place among those not skipped: "2 of 5". */
export function position(s: TourState) {
  return {
    n: s.index - s.skipped.filter((i) => i < s.index).length + 1,
    of: reachable(s),
  };
}
export const canGoBack = (s: TourState) => nearest(s, s.index - 1, -1) >= 0;
export const isLast = (s: TourState) => nearest(s, s.index + 1, 1) < 0;
