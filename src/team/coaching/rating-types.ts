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
  /** What the server's votes move one place (section 7), never what the viewer rated. */
  order?: {
    drills: Record<string, -1 | 1>;
    topics: Partial<Record<Metric, -1 | 1>>;
  };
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
      role: "skater" | "goalie";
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

/** A short mark of what was shown (FNV-1a). Other words have another key, so an old message never rates today's. */
function mark(shown: unknown) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(JSON.stringify(shown)))
    hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0).toString(36);
}
/** The suggested swap of a lineup, as this revision of it shows it. None without a swap. */
export const lineupKey = (
  game: string,
  draft: {
    revision: number;
    alternative?: { from: string; to: string } | null;
    comparison?: { gains: string[]; costs: string[] };
  },
) => {
  const { revision, alternative: swap, comparison } = draft;
  if (!swap) return;
  const { gains = [], costs = [] } = comparison ?? {};
  return `lineup:${game}.${swap.from}.${swap.to}.${mark([revision, gains, costs])}`;
};
/** The written review of one position, in the words `advice` has. */
export const reviewKey = (
  game: string,
  who: "me" | "team",
  advice: {
    topic?: Metric;
    goalie: boolean;
    notes: { heading: string; text: string }[];
  },
) =>
  `review:${game}.${who}.${advice.goalie ? "goalie" : "skater"}.${advice.topic ?? "film"}.${mark(
    advice.notes.map((n) => [n.heading, n.text]),
  )}`;
