import { SCRATCH } from "../copy";

export type SlotKind =
  | "line"
  | "pair"
  | "goal"
  | "spare"
  | "unplaced"
  | "scratch";
export const slotKind = (slot: string): SlotKind =>
  slot.startsWith("L")
    ? "line"
    : slot.startsWith("P")
      ? "pair"
      : slot.startsWith("G")
        ? "goal"
        : slot.startsWith("SC")
          ? "scratch"
          : slot.startsWith("UN")
            ? "unplaced"
            : "spare";
export const slotLine = (slot: string) =>
  Number(/^[LPG](\d+)/.exec(slot)?.[1] ?? 0);

/** A numbered place on a line without a skating position. */
export const isSkaterSlot = (slot: string) => /^L\d+S[1-5]$/.test(slot);
export const onIce = (slot: string) =>
  ["line", "pair", "goal"].includes(slotKind(slot));

/** Interchangeable places on one line give a skater the same assignment. */
export function sameSpot(a?: string | null, b?: string | null) {
  return (
    a === b ||
    Boolean(
      a &&
        b &&
        isSkaterSlot(a) &&
        isSkaterSlot(b) &&
        slotLine(a) === slotLine(b),
    )
  );
}

const ROSTER_ORDER: readonly SlotKind[] = [
  "line",
  "pair",
  "goal",
  "spare",
  "unplaced",
  "scratch",
];
const GAME_DAY_ORDER: readonly SlotKind[] = [
  "goal",
  "line",
  "pair",
  "spare",
  "unplaced",
  "scratch",
];

// Wings flank the center. The left defender precedes the right.
function withinLine(slot: string) {
  if (slot.endsWith("W1") || slot.endsWith("L")) return 0;
  return slot.endsWith("W2") ? 2 : 1;
}

function comparePlaces(a: string, b: string, order: readonly SlotKind[]) {
  return (
    order.indexOf(slotKind(a)) - order.indexOf(slotKind(b)) ||
    slotLine(a) - slotLine(b) ||
    withinLine(a) - withinLine(b)
  );
}

/** The stored roster starts with its lines and orders numbered spares numerically. */
export const slotOrder = (a: string, b: string) =>
  comparePlaces(a, b, ROSTER_ORDER) ||
  Number(/\d+$/.exec(a)?.[0] ?? 0) - Number(/\d+$/.exec(b)?.[0] ?? 0) ||
  a.localeCompare(b);

/** Game Day shows the goalies first and breaks ties by slot id, including for spares. */
export const gameDaySlotOrder = (a: string, b: string) =>
  comparePlaces(a, b, GAME_DAY_ORDER) || a.localeCompare(b);

export function slotTitle(slot: string) {
  switch (slotKind(slot)) {
    case "line":
      return `Line ${slotLine(slot)}`;
    case "pair":
      return `Pair ${slotLine(slot)}`;
    case "goal":
      return "Goalie";
    case "spare":
      return "Spare";
    case "unplaced":
      return "Not placed";
    case "scratch":
      return SCRATCH;
  }
}
