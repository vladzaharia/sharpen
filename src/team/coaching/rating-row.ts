import type { RateKind, Reason, Verdict } from "./rating-types";
import type { Metric } from "./topics";

// Types alone: what the server sends to the learning store about one rating, and the sums it gives back.
export type RatingRow = {
  /** `sent_id`: random, and known to the store alone. */
  id: string;
  kind: RateKind;
  verdict: Verdict;
  reason?: Reason;
  topic?: Metric;
  step?: string;
  drill?: string;
  maker: "tracking" | "rules" | "hosted";
  made: string;
  month: string;
  /** Never together with `film.number`: the two would point at one person. */
  role?: "skater" | "goalie" | "staff";
  /** Only for a play whose film can be in the store. */
  film?: {
    /** LiveBarn's sheet number. */
    sheet: number;
    /** The film's first second since 1970. */
    start: number;
    /** The second of the film. */
    at: number;
    side: "us" | "them";
    number?: number;
    observed: boolean;
    /** What the server's own facts say about the rated claim at that second. Left out where it knows nothing. */
    known?: "wrong" | "right";
    /** The record's color code of the rated side at that time: "us" means nothing to the store. */
    color?: number;
  };
};

export type RatingCount = {
  kind: RateKind;
  made: string;
  up: number;
  down: number;
  reasons: Partial<Record<Reason, number>>;
};
