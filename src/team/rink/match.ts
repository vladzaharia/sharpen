import { Temporal } from "@js-temporal/polyfill";

/**
 * Which game a rink event belongs to (league cadence design 4.1). Pure: no storage, no clock. The Durable Object
 * apply in `link.ts` reads the rows, calls `matchEvents` and writes the answer.
 */

/** An event is matched to a game when their starts are this close, on the same local date. */
export const MATCH_WINDOW_SECONDS = 90 * 60;

export type MatchEvent = { id: string; startsAt: number };
export type MatchGame = { id: string; startsAt: number };

export type Matched = {
  eventId: string;
  gameId: string;
  /** `sticky`: the pair was already stored and holds whatever the times now say. */
  how: "sticky" | "auto";
};
/** An event two games (or two events and one game) fit equally well: left for a person to pick. */
export type Tie = { eventId: string; gameIds: string[] };
export type MatchResult = {
  matched: Matched[];
  ties: Tie[];
  /** Events no game fits. */
  unmatched: string[];
};

/** The local calendar date of an instant in a zone. */
export const localDate = (epochSeconds: number, zone: string): string =>
  Temporal.Instant.fromEpochMilliseconds(epochSeconds * 1000)
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .toString();

export type WallTime = { id: string; date: string; time: string };
export type Dropped = {
  id: string;
  reason: "ambiguous" | "nonexistent" | "invalid";
};

/**
 * Turns wall-clock starts ("2026-11-01" and "01:30") into instants in a zone. A wall time that happens twice
 * (the clocks go back) or never (they go forward) is dropped and returned in `dropped`, so the caller can log it.
 */
export function instantsOf(
  walls: WallTime[],
  zone: string,
): { events: MatchEvent[]; dropped: Dropped[] } {
  const events: MatchEvent[] = [];
  const dropped: Dropped[] = [];
  for (const wall of walls) {
    let wanted: Temporal.PlainDateTime;
    try {
      wanted = Temporal.PlainDateTime.from(`${wall.date}T${wall.time}`, {
        overflow: "reject",
      });
    } catch {
      dropped.push({ id: wall.id, reason: "invalid" });
      continue;
    }
    const earlier = wanted.toZonedDateTime(zone, { disambiguation: "earlier" });
    const later = wanted.toZonedDateTime(zone, { disambiguation: "later" });
    if (earlier.epochMilliseconds === later.epochMilliseconds)
      events.push({
        id: wall.id,
        startsAt: Math.floor(earlier.epochMilliseconds / 1000),
      });
    else
      dropped.push({
        id: wall.id,
        reason:
          Temporal.PlainDateTime.compare(earlier.toPlainDateTime(), wanted) ===
          0
            ? "ambiguous"
            : "nonexistent",
      });
  }
  return { events, dropped };
}

const byTime = <T extends { id: string; startsAt: number }>(a: T, b: T) =>
  a.startsAt - b.startsAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Matches events to a team's games.
 *
 * - `held`: eventId to gameId pairs already stored. They stay, even when the times drifted apart; their games
 *   are not offered to any other event.
 * - On each local date (in `zone`), when the events and the free games are equally many they are paired in
 *   time order (a doubleheader); each pair must still start within 90 minutes.
 * - Otherwise each event takes the nearest free game within 90 minutes. When two events want the same game,
 *   or one event is as near to two games, all of them are left as a tie.
 */
export function matchEvents(input: {
  zone: string;
  events: MatchEvent[];
  games: MatchGame[];
  held: Record<string, string>;
}): MatchResult {
  const { zone } = input;
  const result: MatchResult = { matched: [], ties: [], unmatched: [] };
  const taken = new Set<string>();
  const loose: MatchEvent[] = [];
  for (const event of [...input.events].sort(byTime)) {
    const gameId = input.held[event.id];
    if (gameId !== undefined && !taken.has(gameId)) {
      taken.add(gameId);
      result.matched.push({ eventId: event.id, gameId, how: "sticky" });
    } else loose.push(event);
  }
  const free = input.games.filter((game) => !taken.has(game.id));
  const days = new Set<string>();
  for (const event of loose) days.add(localDate(event.startsAt, zone));
  for (const day of [...days].sort()) {
    const events = loose.filter(
      (event) => localDate(event.startsAt, zone) === day,
    );
    const games = free
      .filter((game) => localDate(game.startsAt, zone) === day)
      .sort(byTime);
    if (events.length === games.length) {
      events.forEach((event, at) => {
        const game = games[at] as MatchGame;
        if (Math.abs(game.startsAt - event.startsAt) <= MATCH_WINDOW_SECONDS)
          result.matched.push({
            eventId: event.id,
            gameId: game.id,
            how: "auto",
          });
        else result.unmatched.push(event.id);
      });
      continue;
    }
    nearest(events, games, result);
  }
  return result;
}

/** The nearest-first rounds: all pairs at the smallest distance are taken when they do not compete. */
function nearest(
  events: MatchEvent[],
  games: MatchGame[],
  result: MatchResult,
) {
  const pairs = events
    .flatMap((event) =>
      games.map((game) => ({
        event,
        game,
        gap: Math.abs(game.startsAt - event.startsAt),
      })),
    )
    .filter((pair) => pair.gap <= MATCH_WINDOW_SECONDS);
  const doneEvents = new Set<string>();
  const doneGames = new Set<string>();
  const tied = new Map<string, Set<string>>();
  for (;;) {
    const open = pairs.filter(
      (pair) => !doneEvents.has(pair.event.id) && !doneGames.has(pair.game.id),
    );
    if (!open.length) break;
    const gap = Math.min(...open.map((pair) => pair.gap));
    const best = open.filter((pair) => pair.gap === gap);
    const wanted = new Map<string, number>();
    const offered = new Map<string, number>();
    for (const pair of best) {
      wanted.set(pair.game.id, (wanted.get(pair.game.id) ?? 0) + 1);
      offered.set(pair.event.id, (offered.get(pair.event.id) ?? 0) + 1);
    }
    for (const pair of best) {
      if (wanted.get(pair.game.id) === 1 && offered.get(pair.event.id) === 1) {
        result.matched.push({
          eventId: pair.event.id,
          gameId: pair.game.id,
          how: "auto",
        });
        doneEvents.add(pair.event.id);
        doneGames.add(pair.game.id);
      } else {
        const games = tied.get(pair.event.id) ?? new Set<string>();
        games.add(pair.game.id);
        tied.set(pair.event.id, games);
        doneEvents.add(pair.event.id);
        // A game in a tie is not taken by anyone else behind its back.
        doneGames.add(pair.game.id);
      }
    }
  }
  for (const event of events) {
    const games = tied.get(event.id);
    if (games)
      result.ties.push({
        eventId: event.id,
        gameIds: [...games].sort(),
      });
    else if (!doneEvents.has(event.id)) result.unmatched.push(event.id);
  }
}
