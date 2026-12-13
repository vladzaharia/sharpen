import {
  type RinkSlot as Place,
  TacticalRink as Rink,
  type RinkPosition,
} from "../../packages/ui/src/rink";
import { runningLateWords } from "../../src/copy";
import { slotKind, slotLine } from "../../src/team/lineup-slots";

export {
  LineDiagram,
  type RinkPosition,
  rinkPositionName,
} from "../../packages/ui/src/rink";

/** Use the published place, never the player's position preference. */
export function rinkPositionForSlot(slot: string): RinkPosition | null {
  if (/^L\d+W1$/.test(slot)) return "LW";
  if (/^L\d+C$/.test(slot)) return "C";
  if (/^L\d+W2$/.test(slot)) return "RW";
  if (/^P\d+L$/.test(slot)) return "LD";
  if (/^P\d+R$/.test(slot)) return "RD";
  if (/^G\d+$/.test(slot)) return "G";
  return null;
}

/** A shared goalie appears on each line. A second goalie or pair only
 * belongs to its own line, even when the next line has a vacancy. */
export function rinkLines(slots: readonly string[], choice?: number) {
  const ice = slots.filter((slot) => rinkPositionForSlot(slot) !== null);
  const goalies = ice.filter((slot) => slotKind(slot) === "goal");
  const numbered = ice.filter(
    (slot) => slotKind(slot) !== "goal" || goalies.length > 1,
  );
  const numbers = [...new Set(numbered.map(slotLine))].sort((a, b) => a - b);
  const line = choice && numbers.includes(choice) ? choice : numbers[0];
  return {
    line,
    options: numbers.map((number) => {
      const unit = numbered.filter((slot) => slotLine(slot) === number);
      const label = unit.some((slot) => slotKind(slot) === "line")
        ? "Line"
        : unit.some((slot) => slotKind(slot) === "pair")
          ? "Pair"
          : "Goalie";
      return { number, label: `${label} ${number}` };
    }),
    positions: new Map(
      ice.flatMap((slot) => {
        const position = rinkPositionForSlot(slot);
        if (
          !position ||
          (slotLine(slot) !== line &&
            !(position === "G" && goalies.length === 1))
        )
          return [];
        return [[slot, position] as const];
      }),
    ),
  };
}

export type RinkSlot = Omit<Place, "delay"> & {
  lateMinutes?: number | null;
  runningLate?: boolean;
};

export function TacticalRink({ slots }: { slots: readonly RinkSlot[] }) {
  return (
    <Rink
      slots={slots.map(({ lateMinutes, runningLate, ...slot }) => ({
        ...slot,
        delay:
          runningLate || (lateMinutes ?? 0) > 0
            ? runningLateWords(lateMinutes)
            : undefined,
      }))}
    />
  );
}
