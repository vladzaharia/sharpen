import type { Metric } from "./topics";

// Types and pure keys alone: the page, the server and Discord all import this file.
export type RateKind = "play" | "step" | "habit" | "lineup" | "review";
export type Reason =
  "notMe" | "didntHappen" | "notUseful" | "wrongTeam" | "wrongPosition";
export type Verdict = "up" | "down";
export type Rating = { verdict: Verdict; reason?: Reason; noted?: boolean };
export type RatingChange = {
  verdict: Verdict | null;
  reason?: Reason | null;
  comment?: string;
};
export type RatingWrite = RatingChange & { team: string; subject: string };
export type RatingReply = { rating: Rating | null };

/** In HoneData as `rate`. Absent: this viewer rates nothing, and no thumbs are drawn. */
export type RateData = {
  /** The viewer's own ratings of the answers in this data, by subject key. */
  mine: Record<string, Rating>;
  /** What this viewer's ratings put last or first (section 6). */
  last: { drills: string[]; topics: Metric[] };
  first: { drills: string[]; topics: Metric[] };
};

/** What the server stores as `subject`. Never sent to a page. */
export type Subject =
  | {
      kind: "play";
      game: string;
      fixture: string;
      at: number;
      metric: Metric;
      side: "us" | "them";
      about: "me" | "mate" | "team" | "them";
      number: number | null;
      observed: boolean;
    }
  | { kind: "step"; step: string; drill: string }
  | { kind: "habit"; opponent: string; metric: Metric | "all" }
  | { kind: "lineup"; game: string; from: string; to: string; revision: number }
  | {
      kind: "review";
      game: string | "all";
      who: "me" | "team";
      topic: Metric | "film";
    };

export const REASONS: Record<RateKind, Reason[]> = {
  play: ["notMe", "didntHappen", "notUseful"], // notMe only if about === "me"
  review: ["notMe", "didntHappen", "notUseful"], // notMe only if who === "me"
  habit: ["wrongTeam", "didntHappen", "notUseful"],
  lineup: ["wrongPosition", "notUseful"],
  step: ["notUseful"],
};
export const COMMENT = 300;
export const playKey = (clip: string, side: "us" | "them", metric: Metric) =>
  `play:${clip}.${side}.${metric}`;
export const habitKey = (opponent: string, metric: Metric | "all") =>
  `habit:${opponent}.${metric}`;
export const stepKey = (step: string, drill: string) => `step:${step}.${drill}`;
export const lineupKey = (game: string, from: string, to: string) =>
  `lineup:${game}.${from}.${to}`;
export const reviewKey = (game: string, who: "me" | "team", topic: string) =>
  `review:${game}.${who}.${topic}`;
