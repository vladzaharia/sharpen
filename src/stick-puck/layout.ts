import { messageSize } from "../discord-layout";
import { type ArenaWeek, arenaMessage, dayBlocks } from "./render";

export const LIMITS = { text: 4000, components: 40 } as const;

// A block the builders refuse (over 4,000 characters) measures as too large.
const measure = (
  week: ArenaWeek,
  part: number,
  parts: number,
  days: string[],
) => {
  try {
    return messageSize(arenaMessage(week, part, parts, days));
  } catch {
    return {
      text: Number.POSITIVE_INFINITY,
      components: Number.POSITIVE_INFINITY,
    };
  }
};

/** Every way to cut `count` days into `parts` contiguous non-empty groups, earliest cuts first. */
function* cuts(count: number, parts: number, from = 1): Generator<number[]> {
  if (parts === 1) {
    yield [];
    return;
  }
  for (let at = from; at <= count - (parts - 1); at++)
    for (const rest of cuts(count, parts - 1, at + 1)) yield [at, ...rest];
}

/** Contiguous day groups for `parts` messages, aligned to the end: when there are fewer days than parts,
 *  the leading parts get []. Minimises the largest measured part; ties → earliest cuts. */
export function splitDays(week: ArenaWeek, parts: number): string[][] {
  const dates = dayBlocks(week).map((b) => b.date);
  if (dates.length < parts)
    return [
      ...Array.from({ length: parts - dates.length }, () => []),
      ...dates.map((date) => [date]),
    ];
  let best: string[][] = [];
  let bestSize = Number.POSITIVE_INFINITY;
  for (const at of cuts(dates.length, parts)) {
    const bounds = [0, ...at, dates.length];
    const groups = bounds.slice(1).map((end, i) => dates.slice(bounds[i], end));
    const largest = Math.max(
      ...groups.map((days, i) => measure(week, i + 1, parts, days).text),
    );
    if (!best.length || largest < bestSize) {
      best = groups;
      bestSize = largest;
    }
  }
  return best;
}

const fits = (week: ArenaWeek, parts: number) =>
  splitDays(week, parts).every((days, i) => {
    const size = measure(week, i + 1, parts, days);
    return size.text <= LIMITS.text && size.components <= LIMITS.components;
  });

/** max(previous, smallest n ≥ 1 whose split keeps every part within LIMITS). Never shrinks within a week.
 *  Throws Error("stick-puck arena does not fit") when one day alone breaks a limit. */
export function partsFor(week: ArenaWeek, previous: number): number {
  const most = Math.max(dayBlocks(week).length, 1);
  for (let n = 1; n <= most; n++)
    if (fits(week, n)) return Math.max(previous, n);
  throw new Error("stick-puck arena does not fit");
}
