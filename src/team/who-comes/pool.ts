/**
 * What is counted, in the one shape of a team's own sums, a server's and all other servers' together: per look, per
 * kind of answer how many stood and how many of those came, and the sums of the exam. No person, team, game or date.
 */
import type { Kind, Look } from "./model";

export const POOL_FORMAT = 1;

/** [answers that stood, of which came] */
export type Tally = [number, number];

export type Exam = {
  games: number;
  /** Sums over the games of the miss in players: ours, counting the In, the team's recent average. */
  ours: number;
  ins: number;
  average: number;
  /** Our lead over each plain number, game by game, and its squares. */
  leadIns: number;
  leadIns2: number;
  leadAverage: number;
  leadAverage2: number;
};

export type LookTotals = {
  kinds: Partial<Record<Kind, Tally>>;
  exam: Exam;
  /** The same over the last 60 days only. */
  recent: Exam;
};

export type Pool = {
  format: number;
  looks: Partial<Record<Look, LookTotals>>;
};
