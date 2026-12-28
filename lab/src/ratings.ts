import type {
  RatingCount,
  RatingRow,
} from "../../src/team/coaching/rating-row";
import type { Reason, Verdict } from "../../src/team/coaching/rating-types";
import type { Purpose } from "./allowed";

/** What one rating of a film may do. Each but `counts` may test; `choose` also prompts and limits. */
export type Use = "teach" | "test" | "choose" | "counts";

/** Film that nothing is ever taught or tuned on. */
const FRESH = ["2026-11-15", "2026-12-13"];

/**
 * From what the film was asked for and who made the rated answer. An answer of a hosted model never teaches: the terms
 * of the readers forbid it. `film` is null where the store holds none.
 */
export function allowedUse(
  film: { purpose: Purpose; day: string } | null,
  maker: RatingRow["maker"],
): Use {
  if (!film || film.purpose === "scouting") return "counts";
  if (film.purpose === "test" || FRESH.includes(film.day)) return "test";
  return maker === "hosted" ? "choose" : "teach";
}

/** A rating of a play on a film the store holds, as its table has it. */
export type Rated = {
  server: string;
  verdict: Verdict;
  reason: Reason | null;
  topic: string | null;
  maker: RatingRow["maker"];
  role: NonNullable<RatingRow["role"]> | null;
  film: string;
  game: string;
  purpose: Purpose;
  day: string;
  at: number;
  side: "us" | "them";
  number: number | null;
  observed: number;
  known: "wrong" | "right" | null;
  color: number | null;
};

export type Case = {
  /** Its place in this answer. It comes from nothing that was sent. */
  id: string;
  film: string;
  game: string;
  at: number;
  /** `notMe`: not this number there. `didntHappen`: that play not there. `wrongTeam`: not this color. */
  reason: "notMe" | "didntHappen" | "wrongTeam";
  topic: string | null;
  side: "us" | "them";
  number: number | null;
  color: number | null;
  observed: boolean;
  role: Rated["role"];
  maker: Rated["maker"];
  use: Use;
  state: "open" | "confirmed" | "refuted";
  /** How many say it, and how many gave the same play a thumb up. */
  people: number;
  against: number;
};

const claimed = (row: Rated): Case["reason"] | null => {
  if (row.reason === "notMe") return row.number === null ? null : "notMe";
  if (row.reason === "didntHappen") return row.topic ? "didntHappen" : null;
  // "us" and "them" mean nothing to the store: without the color the row counts only.
  return row.reason === "wrongTeam" && row.color !== null ? "wrongTeam" : null;
};

/** The server's own facts go before the count of people. Where they disagree, neither settles it. */
function stateOf(said: Rated[], against: number): Case["state"] {
  const wrong = said.some((row) => row.known === "wrong");
  const right = said.some((row) => row.known === "right");
  if (wrong || right)
    return wrong && right ? "open" : wrong ? "confirmed" : "refuted";
  if (said.length >= 2 && !against) return "confirmed";
  return said.length < 2 && against >= 2 ? "refuted" : "open";
}

/**
 * The cases the ratings make. Rows count together only where one server rated the very same play: the app keeps one
 * rating per person and play, so they are different people. Where the server knows nothing, two who say it and nobody
 * against confirm a case, and two against one refute it.
 */
export function casesOf(rows: Rated[]): Case[] {
  const plays = new Map<string, Rated[]>();
  for (const row of rows) {
    const play = JSON.stringify([
      ...[row.server, row.film, row.at, row.topic, row.side],
      ...[row.number, row.color, row.observed, row.maker],
    ]);
    plays.set(play, [...(plays.get(play) ?? []), row]);
  }
  const cases: Case[] = [];
  for (const play of plays.values()) {
    const against = play.filter((row) => row.verdict === "up").length;
    const claims = new Map<Case["reason"], Rated[]>();
    for (const row of play) {
      const reason = claimed(row);
      if (reason) claims.set(reason, [...(claims.get(reason) ?? []), row]);
    }
    for (const [reason, said] of claims) {
      const [first] = said;
      if (!first) continue;
      cases.push({
        id: "",
        film: first.film,
        game: first.game,
        at: first.at,
        reason,
        topic: first.topic,
        side: first.side,
        number: first.number,
        color: first.color,
        observed: first.observed === 1,
        role: said.every((row) => row.role === first.role) ? first.role : null,
        maker: first.maker,
        use: allowedUse(first, first.maker),
        state: stateOf(said, against),
        people: said.length,
        against,
      });
    }
  }
  // Numbered by what they say alone, so that neither an id nor their order leads back to a row or a server.
  const told = (one: Case) => JSON.stringify(one);
  return cases
    .sort((a, b) => told(a).localeCompare(told(b)))
    .map((one, at) => ({ ...one, id: String(at + 1) }));
}

export type Tallied = {
  kind: RatingCount["kind"];
  made: string;
  verdict: Verdict;
  reason: Reason | null;
  n: number;
};

/** Sums by kind and version alone. No row, server or film comes out of it. */
export function sums(rows: Tallied[]): RatingCount[] {
  const found = new Map<string, RatingCount>();
  for (const { kind, made, verdict, reason, n } of rows) {
    const key = JSON.stringify([kind, made]);
    const count = found.get(key) ?? {
      kind,
      made,
      up: 0,
      down: 0,
      reasons: {},
    };
    count[verdict] += n;
    if (reason) count.reasons[reason] = (count.reasons[reason] ?? 0) + n;
    found.set(key, count);
  }
  return [...found.values()];
}
