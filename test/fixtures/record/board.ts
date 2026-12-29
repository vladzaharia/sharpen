import type { Scoreboard, Shown } from "../../../src/team/coaching/record/form";

/** The board from a second on, until the next line. A clock that runs counts down from what it shows. */
export type Line = {
  at: number;
  period?: number;
  left: number;
  runs?: boolean;
  dark?: boolean;
};
export type Change = Pick<
  Scoreboard["changes"][number],
  "side" | "from" | "to" | "after" | "by"
>;
/** A made-up board. A picture every 2 s. Changes in seconds. */
export function part(lines: Line[], end: number, changes: Change[]): Scoreboard {
  const times = Array.from({ length: end / 2 + 1 }, (_, i) => i * 2);
  let period = 1;
  const shown = times.map((t) => {
    const line = lines.findLast((l) => l.at <= t) as Line;
    period = line.period ?? period;
    const left = line.left - (line.runs ? t - line.at : 0);
    return line.dark ? null : { left: Math.max(0, left), period };
  });
  const runs = (key: "left" | "period") =>
    shown.map((s): Shown => [1, s ? s[key] : "dark"]);
  const at = (t: number) => shown[t / 2];
  return {
    ...{ v: 1, why: null, periods: [] },
    home: [[times.length, "unsure"]],
    guest: [[times.length, "unsure"]],
    at: times.map((_, i) => (i ? 20 : 0)),
    clock: runs("left"),
    period: runs("period"),
    changes: changes.map((c) => {
      const [a, b] = [at(c.after)?.left ?? null, at(c.by)?.left ?? null];
      return {
        ...{ ...c, after: c.after * 10, by: c.by * 10, clock: [a, b] },
        ran: a === null || b === null ? null : a !== b,
        period: at(c.by)?.period ?? null,
      };
    }),
  };
}
export const change = (
  side: "home" | "guest",
  from: number,
  to: number,
  by: number,
  after = by - 2,
): Change => ({ side, from, to, after, by });

