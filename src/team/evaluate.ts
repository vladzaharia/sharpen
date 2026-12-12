import { Temporal } from "@js-temporal/polyfill";

/**
 * The early-warning evaluator (design 18.6 item 3): pure, no clock and no I/O, like `buildLineup`. `discipline.ts`
 * re-exports it. The same input gives the same output.
 */

export const PENALTY_CLASSES = [
  "minor",
  "double",
  "major",
  "misconduct",
  "game",
  "match",
  "bench",
  "shot",
  "unknown",
] as const;
export type PenaltyClass = (typeof PENALTY_CLASSES)[number];
export type PenaltySource = "league" | "upload" | "ca";

/** The typed rule values the evaluator reads (design 18.4); null is unset. */
export type RuleValues = {
  /** Only games governed by the same authority contribute to a progressive sanction. */
  scope?: string | null;
  /** `three_penalty_limit`. */
  limit: {
    limit: number;
    misconduct: number;
    doubleMinor: number;
    penaltyShot: number;
    benchMinor: number;
  } | null;
  /** `three_penalty_ladder`. */
  ladder: {
    steps: { occurrence: number; games: number }[];
    committeeFrom: number;
  } | null;
  majorMinimum: number | null;
  secondMajorMinimum: number | null;
  thirdMajorMinimum: number | null;
  gameMisconductGames: number | null;
  match: { games: number; openEnded: boolean; ifSuspended?: true } | null;
  windowMonths: number | null;
  countGameMisconductWithMajor: boolean | null;
  countMatch: boolean | null;
  /** `ineligible_ladder`: the least games a Captain or Alternate is out, per occurrence; null for the open-ended step. */
  ineligible:
    | { occurrence: number; effect?: string; captainGamesMin: number | null }[]
    | null;
};

export type EventKind =
  | "three-penalty"
  | "major"
  | "game-misconduct"
  | "match"
  | "ineligible-forfeit";

export type DisciplineEvent = {
  /** `<kind>:<gameId>:<personId>[:<n>]`, n the major's place among the person's majors in the game. */
  id: string;
  kind: EventKind;
  gameId: string;
  teamId: string;
  localDate: string;
  ordinal: number;
  /** Null: no suspension is expected (ordinal 1 or 2 of a three-penalty game). */
  minimum: number | null;
  openEnded: boolean;
  leagueDecides: boolean;
  /** The penalty ids and rule value keys the event used. */
  basis: { penalties: string[]; keys: string[] };
};

export type EvaluatePenalty = {
  id: string;
  gameId: string;
  teamId: string;
  localDate: string;
  startsAt: number;
  /** Row order on the league page; null for a row a person entered. */
  seq?: number | null;
  class: PenaltyClass;
  source: PenaltySource;
};
export type EvaluateForfeit = {
  gameId: string;
  teamId: string;
  localDate: string;
  ordinalInSeason: number;
};
export type EvaluateInput = {
  personId: string;
  penalties: EvaluatePenalty[];
  forfeits: EvaluateForfeit[];
  values: (gameId: string) => RuleValues;
};

type Pending = Omit<DisciplineEvent, "ordinal" | "minimum" | "openEnded"> & {
  startsAt: number;
  order: string;
  /** Whether this event counts toward the ordinals of later ones. */
  definite: boolean;
};

const plain = (date: string) => Temporal.PlainDate.from(date);

/** What a class counts toward the limit, before the two unset values (design 18.6 item 1). */
function weight(c: PenaltyClass, v: NonNullable<RuleValues["limit"]>) {
  switch (c) {
    case "minor":
    case "major":
      return 1;
    case "shot":
      return v.penaltyShot;
    case "misconduct":
      return v.misconduct;
    case "double":
      return v.doubleMinor;
    case "bench":
      return v.benchMinor;
    case "game":
    case "match":
    case "unknown":
      return 0;
  }
}

/** Whether `date` lies in `(of − months, of]`. */
const within = (date: string, of: string, months: number) =>
  date <= of && date > plain(of).subtract({ months }).toString();

export function evaluateDiscipline(input: EvaluateInput): {
  events: DisciplineEvent[];
} {
  const person = input.personId;
  const pending: Pending[] = [];
  const games = new Map<string, EvaluatePenalty[]>();
  for (const p of input.penalties)
    games.set(p.gameId, [...(games.get(p.gameId) ?? []), p]);
  const byId = (a: EvaluatePenalty, b: EvaluatePenalty) =>
    (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const [gameId, rows] of [...games].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const sorted = [...rows].sort(byId);
    const first = sorted[0] as EvaluatePenalty;
    const values = input.values(gameId);
    const base = {
      gameId,
      teamId: first.teamId,
      localDate: first.localDate,
      startsAt: first.startsAt,
    };
    const majors = sorted.filter((p) => p.class === "major");
    const withMajor = majors.length > 0;
    // 1. Three penalties in one game.
    const limit = values.limit;
    if (limit) {
      const gm = sorted.some((p) => p.class === "game");
      const match = sorted.some((p) => p.class === "match");
      const gmSet = values.countGameMisconductWithMajor;
      let counted = 0;
      let possible = 0;
      for (const p of sorted) {
        if (p.class === "game") {
          const counts = !withMajor || gmSet ? 1 : 0;
          counted += counts;
          possible += gmSet === null && withMajor ? 1 : counts;
        } else if (p.class === "match") {
          const counts = values.countMatch ? 1 : 0;
          counted += counts;
          possible += values.countMatch === null ? 1 : counts;
        } else {
          counted += weight(p.class, limit);
          possible += weight(p.class, limit);
        }
      }
      // An unset value only matters when counting it would reach the limit.
      const uncertain = counted < limit.limit && possible >= limit.limit;
      if (counted >= limit.limit || uncertain)
        pending.push({
          ...base,
          id: `three-penalty:${gameId}:${person}`,
          kind: "three-penalty",
          leagueDecides: uncertain,
          definite: !uncertain,
          order: "0",
          basis: {
            penalties: sorted.map((p) => p.id),
            keys: [
              "three_penalty_limit",
              ...(gm && withMajor ? ["count_game_misconduct_with_major"] : []),
              ...(match ? ["count_match"] : []),
            ],
          },
        });
    }
    // 3. Each major.
    for (const [index, p] of majors.entries())
      pending.push({
        ...base,
        id: `major:${gameId}:${person}:${index + 1}`,
        kind: "major",
        leagueDecides: true,
        definite: true,
        order: String(p.seq ?? index + 1).padStart(6, "0"),
        basis: { penalties: [p.id], keys: ["major_minimum"] },
      });
    // 4. A game misconduct with no major in the game.
    if (!withMajor && sorted.some((p) => p.class === "game"))
      pending.push({
        ...base,
        id: `game-misconduct:${gameId}:${person}`,
        kind: "game-misconduct",
        leagueDecides: false,
        definite: true,
        order: "0",
        basis: {
          penalties: sorted.filter((p) => p.class === "game").map((p) => p.id),
          keys: ["game_misconduct_games"],
        },
      });
    // 5. A match penalty.
    if (sorted.some((p) => p.class === "match"))
      pending.push({
        ...base,
        id: `match:${gameId}:${person}`,
        kind: "match",
        leagueDecides: true,
        definite: true,
        order: "0",
        basis: {
          penalties: sorted.filter((p) => p.class === "match").map((p) => p.id),
          keys: ["match_minimum"],
        },
      });
  }

  const events: DisciplineEvent[] = [];
  const chrono = (a: Pending, b: Pending) =>
    a.localDate.localeCompare(b.localDate) ||
    a.startsAt - b.startsAt ||
    a.order.localeCompare(b.order) ||
    a.id.localeCompare(b.id);
  for (const kind of ["three-penalty", "major"] as const) {
    const same = pending.filter((e) => e.kind === kind).sort(chrono);
    for (const event of same) {
      const values = input.values(event.gameId);
      const months = values.windowMonths;
      // The ordinal counts the definite events in the window up to this one; one that may not count is read as if it did.
      const inWindow =
        months === null
          ? []
          : same.filter(
              (other) =>
                input.values(other.gameId).scope === values.scope &&
                chrono(other, event) <= 0 &&
                within(other.localDate, event.localDate, months),
            );
      const ordinal =
        months === null
          ? 1
          : inWindow.filter((other) => other.definite || other.id === event.id)
              .length;
      // With no window the ordinal is unknown, and so is it after an earlier event that may not count.
      const unsure =
        months === null ||
        (kind === "three-penalty" &&
          inWindow.some((other) => !other.definite && other.id !== event.id));
      events.push(
        finish(
          event,
          ordinal,
          kind === "major" ? major(ordinal, values) : ladder(ordinal, values),
          unsure,
        ),
      );
    }
  }
  for (const event of pending.filter((e) => e.kind === "game-misconduct")) {
    const v = input.values(event.gameId).gameMisconductGames;
    events.push(finish(event, 1, { minimum: v, openEnded: false }));
  }
  for (const event of pending.filter((e) => e.kind === "match")) {
    const v = input.values(event.gameId).match;
    events.push(
      finish(event, 1, {
        minimum: v?.ifSuspended ? null : (v?.games ?? null),
        openEnded: v?.openEnded ?? false,
      }),
    );
  }
  // 6. An ineligible forfeit, once per Captain or Alternate of that team.
  for (const f of input.forfeits) {
    const steps = input.values(f.gameId).ineligible;
    const step = steps
      ?.filter((s) => s.occurrence <= f.ordinalInSeason)
      .sort((a, b) => a.occurrence - b.occurrence)
      .at(-1);
    const known = steps
      ?.filter((s) => s.captainGamesMin !== null)
      .sort((a, b) => a.occurrence - b.occurrence)
      .at(-1);
    events.push({
      id: `ineligible-forfeit:${f.gameId}:${person}`,
      kind: "ineligible-forfeit",
      gameId: f.gameId,
      teamId: f.teamId,
      localDate: f.localDate,
      ordinal: f.ordinalInSeason,
      minimum: step
        ? (step.captainGamesMin ?? known?.captainGamesMin ?? null)
        : null,
      openEnded: !!step && step.captainGamesMin === null,
      leagueDecides: false,
      basis: { penalties: [], keys: ["ineligible_ladder"] },
    });
  }
  return { events: events.sort((a, b) => a.id.localeCompare(b.id)) };
}

type Length = { minimum: number | null; openEnded: boolean };

function finish(
  event: Pending,
  ordinal: number,
  length: Length,
  unsure = false,
): DisciplineEvent {
  const { startsAt: _s, order: _o, definite: _d, ...rest } = event;
  return {
    ...rest,
    ordinal,
    ...length,
    leagueDecides: rest.leagueDecides || unsure,
  };
}

/** The ladder (KHL p.14 item 2): the third occurrence in the window is the first with a length. */
export function ladder(ordinal: number, v: RuleValues): Length {
  if (!v.ladder || ordinal < 3) return { minimum: null, openEnded: false };
  const steps = [...v.ladder.steps].sort((a, b) => a.occurrence - b.occurrence);
  const step = steps.filter((s) => s.occurrence <= ordinal).at(-1);
  return {
    minimum: step?.games ?? null,
    openEnded: ordinal >= v.ladder.committeeFrom,
  };
}

/** Majors (KHL p.14): 2, then 2 + 4 in addition, then 20. */
function major(ordinal: number, v: RuleValues): Length {
  const first = v.majorMinimum;
  const second = v.secondMajorMinimum;
  const third = v.thirdMajorMinimum;
  if (ordinal === 1) return { minimum: first, openEnded: false };
  if (ordinal === 2)
    return {
      minimum: first !== null && second !== null ? first + second : null,
      openEnded: false,
    };
  return { minimum: third, openEnded: false };
}
