import type { Payer } from "../../credits/film";
import type { IceEvent } from "../../stick-puck/film-calendar";
import { isMetric, type Metric, topics } from "./topics";
import type { RunStatus } from "./video-api";

// Omit identities from the shared list. A player can only associate their own
// account with one unclaimed print from this particular recording. A Captain or
// Alternate says whose a print is, so only they learn who has it.
export type IcePrint = {
  number: number;
  color: number;
  at: number;
  more?: number[];
  mine?: "auto" | "manual";
  taken?: true;
  /** For a Captain or Alternate: the person who has it. */
  wearer?: string;
  /** With `wearer`: their figures stay closed until a Captain or Alternate names them. */
  unsure?: true;
};

export type IcePattern = {
  key: Metric;
  hits: number;
  seen: number;
  // The example belongs to the signed-in skater on this recording.
  mine?: { hits: number; seen: number; start: number };
};

export function iceJumps(
  print: Pick<IcePrint, "at" | "more">,
  seconds: number,
) {
  const { at, more } = print;
  if (!Number.isFinite(at) || at < 0 || at >= seconds) return [];
  if (!Array.isArray(more) || more.length > 2) return [at];
  const times = [at];
  let previous = at;
  for (const time of more) {
    if (!Number.isFinite(time) || time >= seconds || time - previous < 30)
      return [at];
    times.push(time);
    previous = time;
  }
  return times;
}

export type IceSession = IceEvent & {
  goalieCamera?: "upload" | "clips";
  requestable: boolean;
  /** Longer than a review can take. */
  long?: true;
  status?: RunStatus;
  waiting?: true;
  partial?: true;
  /** Who paid for the review: the team, or the person reading this. */
  paid?: Payer;
  replay?: string;
  version?: string;
  /** The version for a Captain or Alternate who says whose a print is, also while their own match is disputed. */
  assign?: string;
  prints?: IcePrint[];
  reviewed?: number;
  reviewedSeconds?: number;
  observations?: number;
  personal?: number;
  patterns?: IcePattern[];
};
export type IceCatalog = {
  teamId: string;
  events: IceSession[];
};
export type IcePreview = {
  teamId: string;
  id: string;
  sessionId: string;
  confirmation: string;
  credits: number;
  payer: Payer;
  clips: number;
  minutes: number;
  duplicate: boolean;
};
export type IceAction =
  // A Captain or Alternate may name the payer. Without one the team pays
  // for them, and a player pays for themself.
  | { action: "preview"; sessionId: string; id: string; payer?: Payer }
  | {
      action: "run";
      sessionId: string;
      id: string;
      confirmation: string;
      payer?: Payer;
    }
  | {
      action: "match" | "unmatch";
      sessionId: string;
      version: string;
      number: number;
      color: number;
    }
  // A Captain or Alternate says who wore it, or `null` for nobody.
  | {
      action: "assign";
      sessionId: string;
      version: string;
      number: number;
      color: number;
      person: string | null;
    };

export function iceHighlights(event: IceSession) {
  const wearer = event.prints?.find((p) => p.mine);
  if (
    !event.replay ||
    event.status !== "complete" ||
    !Array.isArray(event.patterns)
  )
    return [];
  return event.patterns.flatMap(({ key, hits, seen, mine }) => {
    if (
      !isMetric(key) ||
      topics[key].kind !== "own" ||
      !Number.isInteger(hits) ||
      !Number.isInteger(seen) ||
      seen < 1 ||
      hits < 0 ||
      hits > seen
    )
      return [];
    const personal =
      wearer &&
      mine &&
      Number.isInteger(mine.seen) &&
      mine.seen > 0 &&
      mine.seen <= seen &&
      Number.isInteger(mine.hits) &&
      mine.hits >= 0 &&
      mine.hits <= Math.min(hits, mine.seen) &&
      mine.seen - mine.hits <= seen - hits &&
      Number.isFinite(mine.start) &&
      mine.start >= 0 &&
      mine.start < event.endsAt - event.startsAt
        ? {
            wearer,
            start: mine.start,
            total: `You ${mine.hits} of ${mine.seen}`,
          }
        : undefined;
    return [
      {
        key,
        name: topics[key].name,
        total: `${personal ? "Session " : ""}${hits} of ${seen}`,
        example: personal,
      },
    ];
  });
}
