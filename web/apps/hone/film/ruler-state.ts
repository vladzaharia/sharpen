/** What stands on a ruler: a goal, a save or a whistle stands taller. */
export type Mark = {
  at: number;
  kind?: "goal" | "save" | "offside";
  /** Written under the ruler. */
  name?: string;
};

/** Seconds between two ticks. Every fifth is long, of halves every second. */
export function filmTicks(span: number) {
  if (span > 1800) return 60;
  if (span > 600) return 30;
  if (span > 120) return 10;
  if (span > 30) return 5;
  return span > 14 ? 1 : 0.5;
}

/** Where each name goes, given where it starts and how wide it is, from first
 * to last: to the left of its line where it would run out, a row down where it
 * would touch the next, so that no line crosses a word. */
export function nameRows(
  names: readonly { left: number; width: number }[],
  room: number,
) {
  const starts: number[] = [];
  return names
    .toReversed()
    .map(({ left, width }) => {
      const turned = left + width > room && left - width >= 0;
      const from = turned ? left - width : left;
      const free = starts.findIndex((start) => start > from + width + 8);
      const row = free < 0 ? starts.length : free;
      starts[row] = from;
      return { row, turned };
    })
    .reverse();
}

/** A goal or a save lay between the two seconds. */
export const passes = (marks: readonly Mark[], from: number, to: number) =>
  marks.some(
    ({ kind, at }) =>
      (kind === "goal" || kind === "save") && (at - from) * (at - to) < 0,
  );
