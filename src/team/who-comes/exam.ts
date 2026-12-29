/** Whether the number may be said: it must have been closer than both plain numbers, by more than chance. */
import type { Exam } from "./pool";

/** What was written before a game, and how many came. */
export type Counted = {
  ours: number;
  ins: number;
  average: number;
  came: number;
};

const LEAST_GAMES = 10;
const BELOW = 0.9;
const DOUBTS = 2;
/** One team is judged over this many of its latest counted games. */
export const TEAM_GAMES = 10;

export const noExam = (): Exam => ({
  games: 0,
  ours: 0,
  ins: 0,
  average: 0,
  leadIns: 0,
  leadIns2: 0,
  leadAverage: 0,
  leadAverage2: 0,
});

export function addExams(a: Exam, b: Exam): Exam {
  const out = noExam();
  for (const key of Object.keys(out) as (keyof Exam)[])
    out[key] = a[key] + b[key];
  return out;
}

export function examOf(rows: readonly Counted[]): Exam {
  const out = noExam();
  for (const row of rows) {
    const ours = Math.abs(row.ours - row.came);
    const ins = Math.abs(row.ins - row.came);
    const average = Math.abs(row.average - row.came);
    out.games++;
    out.ours += ours;
    out.ins += ins;
    out.average += average;
    out.leadIns += ins - ours;
    out.leadIns2 += (ins - ours) ** 2;
    out.leadAverage += average - ours;
    out.leadAverage2 += (average - ours) ** 2;
  }
  return out;
}

/** Ten games, a miss a tenth below the better plain number's, and a lead over it of twice its own doubt. */
export function proven(exam: Exam): boolean {
  const n = exam.games;
  if (n < LEAST_GAMES) return false;
  const byIns = exam.ins <= exam.average;
  if (exam.ours > BELOW * (byIns ? exam.ins : exam.average)) return false;
  const lead = (byIns ? exam.leadIns : exam.leadAverage) / n;
  const squares = byIns ? exam.leadIns2 : exam.leadAverage2;
  const spread = Math.sqrt(Math.max(0, squares - n * lead ** 2) / (n - 1));
  return lead > 0 && lead >= (DOUBTS * spread) / Math.sqrt(n);
}

const worse = (exam: Exam) => exam.ours > Math.min(exam.ins, exam.average);

/** Everywhere: the bar holds, and the last 60 days, once they hold ten games, were no worse than a plain number. */
export const holds = (exam: Exam, recent: Exam) =>
  proven(exam) && !(recent.games >= LEAST_GAMES && worse(recent));

/** One team, its latest counted games first or last alike: ours missed more than the better plain one. */
export const teamSilent = (latest: readonly Counted[]) =>
  latest.length >= TEAM_GAMES && worse(examOf(latest));
