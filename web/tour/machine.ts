import {
  fixedPage,
  onPage,
  type TourDescriptor,
  type TourStep,
} from "../../src/core/tours";

/** The anchor a step points at: its narrow one on a phone, where that is set. */
export const stepAnchor = (
  step: Pick<TourStep, "anchor" | "narrowAnchor">,
  narrow: boolean,
) => (narrow && step.narrowAnchor) || step.anchor;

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
  /** The step was reached by using a do step's anchor, which may be taking the person to its page. */
  wait: boolean;
  /** How the last tour ended. `quiet`: too few steps could be shown to count as seen. */
  outcome: "done" | "dismissed" | "quiet" | null;
};

export type TourAction =
  | { type: "start"; tour: TourDescriptor; at?: number }
  /** `absent`: later steps of this page whose anchor is not on it, left out of the total at once. */
  | { type: "found"; absent?: readonly number[] }
  | { type: "missing" }
  | { type: "next" }
  | { type: "back" }
  /** A do step's Skip was pressed. */
  | { type: "skip" }
  /** A do step's anchor was used. */
  | { type: "used" }
  /** The anchor left the page while the card showed. */
  | { type: "lost" }
  /** The person went to a later step's page themselves. */
  | { type: "jump"; to: number }
  /** Esc or Close. */
  | { type: "close" }
  /** The tour's module went off, or the person left the tour's pages: end without recording. */
  | { type: "stop" }
  | { type: "dialog"; open: boolean };

export const IDLE: TourState = {
  tour: null,
  index: 0,
  phase: "idle",
  dir: 1,
  skipped: [],
  hidden: false,
  wait: false,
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

function forward(s: TourState, wait = false): TourState {
  const i = nearest(s, s.index + 1, 1);
  if (i < 0)
    return end(count(s) > 1 && reachable(s) < MIN_SHOWN ? "quiet" : "done");
  return { ...s, index: i, dir: 1, phase: "seeking", wait };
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
      return s.phase === "seeking"
        ? {
            ...s,
            phase: "showing",
            skipped: a.absent?.length
              ? [...new Set([...s.skipped, ...a.absent])]
              : s.skipped,
          }
        : s;
    case "missing": {
      if (s.phase !== "seeking") return s;
      // A task depends on the preceding control. Losing it cannot be
      // counted as success or open a different page on the person's behalf.
      if (!s.tour?.overview) return end("quiet");
      const next = { ...s, skipped: [...s.skipped, s.index] };
      if (reachable(next) < MIN_SHOWN) return end("quiet");
      const ahead = nearest(next, s.index + s.dir, s.dir);
      // Backing into a missing first step carries on forward instead.
      const i = ahead >= 0 ? ahead : nearest(next, s.index + 1, 1);
      if (i < 0) return end("quiet");
      return { ...next, index: i, dir: ahead >= 0 ? s.dir : 1, wait: false };
    }
    case "next":
    case "skip":
      return s.phase === "showing" ? forward(s) : s;
    case "used":
      return s.phase === "showing" ? forward(s, true) : s;
    case "lost":
      return s.phase === "showing"
        ? { ...s, phase: "seeking", wait: !s.tour?.overview }
        : s;
    case "jump":
      return a.to > s.index && a.to < count(s)
        ? { ...s, index: a.to, dir: 1, phase: "seeking", wait: false }
        : s;
    case "back": {
      if (s.phase !== "showing") return s;
      const i = nearest(s, s.index - 1, -1);
      return i < 0
        ? s
        : { ...s, index: i, dir: -1, phase: "seeking", wait: false };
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

/**
 * What the seeking step needs before its anchor can be looked for: `here` when the person is on
 * its page; `wait` while a used do step takes them there; `open` a page the engine can go to
 * (where the step showed before, or its fixed page); `missing` when neither is possible.
 */
export function arrival(
  s: TourState,
  pathname: string,
  seen: ReadonlyMap<number, string>,
): { kind: "here" | "wait" | "missing" } | { kind: "open"; to: string } {
  const step = s.tour?.steps[s.index];
  if (!step || onPage(step.route, pathname)) return { kind: "here" };
  if (s.wait) return { kind: "wait" };
  const before = seen.get(s.index);
  if (before) return { kind: "open", to: before };
  return fixedPage(step.route)
    ? { kind: "open", to: step.route }
    : { kind: "missing" };
}

/**
 * What a change of page means for a running tour: nothing on the current step's page, a jump to
 * the first later step on the new page, and otherwise the end, quietly.
 */
export function moved(s: TourState, pathname: string): TourAction | null {
  if (s.phase === "idle" || !s.tour) return null;
  const steps = s.tour.steps;
  if (onPage(steps[s.index]?.route ?? "", pathname)) return null;
  for (let i = s.index + 1; i < steps.length; i++)
    if (onPage(steps[i]?.route ?? "", pathname)) return { type: "jump", to: i };
  return { type: "stop" };
}
