import { messageSize } from "../discord-layout";
import type { ArenaWeek } from "./arena-week";
import { arenaMessage, BUDGET, dayBlocks } from "./render";

export const LIMITS = { text: 4000, components: 40 } as const;

export { BUDGET };

// A block the builders refuse (over 4,000 characters) measures as too large; any other error propagates.
const measure = (
  week: ArenaWeek,
  part: number,
  parts: number,
  days: string[],
  blocks: ReturnType<typeof dayBlocks>,
) => {
  try {
    const message = arenaMessage(week, part, parts, days, blocks);
    return message ? messageSize(message) : { text: 0, components: 0 };
  } catch (error) {
    if (typeof (error as { constraint?: unknown }).constraint !== "string")
      throw error;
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

/** Pack a week with split days in one pass. The number of possible cuts grows exponentially. */
function busyParts(
  week: ArenaWeek,
  blocks: ReturnType<typeof dayBlocks>,
): string[][] {
  const groups: string[][] = [];
  for (const block of blocks) {
    const last = groups.at(-1);
    if (last) {
      const size = measure(
        week,
        groups.length,
        groups.length,
        [...last, block.key],
        blocks,
      );
      if (size.text <= BUDGET.text && size.components <= BUDGET.components) {
        last.push(block.key);
        continue;
      }
    }
    const size = measure(
      week,
      groups.length + 1,
      groups.length + 1,
      [block.key],
      blocks,
    );
    if (size.text > BUDGET.text || size.components > BUDGET.components)
      throw new Error("stick-puck session does not fit");
    groups.push([block.key]);
  }
  return groups;
}

/** Contiguous groups aligned to the last post. Ordinary weeks balance whole days. */
export function splitDays(
  week: ArenaWeek,
  parts: number,
  blocks = dayBlocks(week),
): string[][] {
  const dates = blocks.map((b) => b.key);
  if (dates.length < parts)
    return [
      ...Array.from({ length: parts - dates.length }, () => []),
      ...dates.map((date) => [date]),
    ];
  if (blocks.some((block) => block.key !== block.date)) {
    const groups = busyParts(week, blocks);
    while (groups.length < parts) {
      const at = groups.findIndex((group) => group.length > 1);
      if (at < 0) break;
      const group = groups[at] as string[];
      groups.splice(at, 0, group.splice(0, 1));
    }
    return groups;
  }
  let best: string[][] = [];
  let bestSize = Number.POSITIVE_INFINITY;
  for (const at of cuts(dates.length, parts)) {
    const bounds = [0, ...at, dates.length];
    const groups = bounds.slice(1).map((end, i) => dates.slice(bounds[i], end));
    const largest = Math.max(
      ...groups.map(
        (days, i) => measure(week, i + 1, parts, days, blocks).text,
      ),
    );
    if (!best.length || largest < bestSize) {
      best = groups;
      bestSize = largest;
    }
  }
  return best;
}

const fits = (
  week: ArenaWeek,
  parts: number,
  blocks: ReturnType<typeof dayBlocks>,
) =>
  splitDays(week, parts, blocks).every((days, i) => {
    const size = measure(week, i + 1, parts, days, blocks);
    return size.text <= BUDGET.text && size.components <= BUDGET.components;
  });

/** max(previous, smallest n ≥ 1 whose split keeps every part within LIMITS). Never shrinks within a week.
 *  A busy day continues at a session boundary. */
export function partsFor(week: ArenaWeek, previous: number): number {
  const blocks = dayBlocks(week);
  if (blocks.some((block) => block.key !== block.date))
    return Math.max(previous, busyParts(week, blocks).length);
  const most = Math.max(blocks.length, 1);
  for (let n = 1; n <= most; n++)
    if (fits(week, n, blocks)) return Math.max(previous, n);
  throw new Error("stick-puck arena does not fit");
}
