/**
 * What a game's ticket shows. `ticketState` is the only place that decides it, from what is stored and the time;
 * whoever draws, edits or answers asks here. `ticketEdges` names the moments at which the answer changes by itself.
 */
import type { CardGame } from "../card";
import { cardPostId } from "../card-post";
import { teamRoom } from "../rink/room";
import { readRoster } from "../roster";
import { gameSettings } from "../settings";
import { benchCount } from "../waitlist";
import {
  EDITED_FOR,
  gameDayFrom,
  lateFrom,
  MOVED_FOR,
  nightFrom,
  sameEvening,
} from "./times";

export type TicketState =
  // The week
  | "announced"
  | "answered"
  | "full"
  // The night
  | "tonight"
  | "tonight_open"
  | "hole"
  | "filled"
  | "room"
  | "started"
  // The end
  | "final"
  | "sheet"
  // What comes between
  | "moved_time"
  | "moved_rink"
  | "postponed"
  | "new_date"
  | "cancelled";

type Bench = { in: number; max: number | null };
/** Times are epoch seconds. */
export type TicketFacts = {
  practice: boolean;
  status: string;
  startsAt: number;
  endsAt: number;
  timeZone: string;
  /**
   * The last move in time, and what the ticket said before it moved. `since` is the move that `from` is read from,
   * when it is an earlier one.
   */
  moved: { at: number; from: number; since?: number } | null;
  rinkMovedAt: number | null;
  /** The rink the ticket named before, while that is news. */
  rinkWas?: string;
  /** Players who said something, whatever it was. */
  answers: number;
  skaters: Bench;
  goalies: Bench;
  /** How many the team dresses to play at all, and with how many goalies. */
  needs: { players: number; goalies: number };
  linesOut: number | null;
  room: string;
  /** A goalie who was asked for this game is in. */
  filled: boolean;
  /** The league's sheet is in. */
  sheet: boolean;
};

const over = (status: string) => status === "final" || status === "forfeit";
const night = (facts: TicketFacts) =>
  nightFrom(facts.startsAt, facts.timeZone, facts.linesOut);

/** The night's ticket, in every state from there to the end. */
export const isNight = (facts: TicketFacts, now: number) => now >= night(facts);

export const ticketMoved = (state: TicketState) =>
  state === "moved_time" || state === "new_date";

/** Every spot for a skater is taken. Without a maximum a game is never full. */
export const isFull = ({ skaters }: Pick<TicketFacts, "skaters">) =>
  skaters.max !== null && skaters.in >= skaters.max;

function moved(facts: TicketFacts, now: number): TicketState | undefined {
  const { moved: move, rinkMovedAt } = facts;
  const fresh = (at: number) => now < at + MOVED_FOR;
  if (move && fresh(move.at)) {
    if (!sameEvening(move.from, facts.startsAt, facts.timeZone))
      return "new_date";
    if (rinkMovedAt === null || rinkMovedAt <= move.at) return "moved_time";
  }
  if (rinkMovedAt !== null && fresh(rinkMovedAt)) return "moved_rink";
}

export function ticketState(facts: TicketFacts, now: number): TicketState {
  if (facts.status === "cancelled") return "cancelled";
  if (facts.status === "postponed") return "postponed";
  if (over(facts.status) && !facts.practice)
    return facts.sheet ? "sheet" : "final";
  const started = now >= facts.startsAt;
  // A practice has neither: its ticket stands as it was.
  if (started && !facts.practice) return "started";
  const tonight = now >= night(facts);
  if (tonight && !facts.practice) {
    const short = facts.skaters.in + facts.goalies.in < facts.needs.players;
    const empty = facts.needs.goalies > 0 && !facts.goalies.in;
    if (empty || short) return "hole";
  }
  const move = moved(facts, now);
  if (move) return move;
  if (tonight) {
    if (facts.room) return "room";
    if (!facts.practice) {
      if (facts.filled) return "filled";
    }
    return isFull(facts) ? "tonight" : "tonight_open";
  }
  if (isFull(facts)) return "full";
  return facts.answers ? "answered" : "announced";
}

/** From then on the ticket is not edited any more. Its buttons still answer. */
export const editedUntil = (facts: Pick<TicketFacts, "endsAt">) =>
  facts.endsAt + EDITED_FOR;

/** The moments still to come at which `ticketState` may answer differently, or the ticket stops. */
export function ticketEdges(facts: TicketFacts, now: number): number[] {
  const moves = [
    facts.moved?.at,
    facts.moved?.since,
    facts.rinkMovedAt,
  ].flatMap((at) => (at ? [at + MOVED_FOR] : []));
  const live =
    facts.status === "scheduled"
      ? [
          night(facts),
          // "Tomorrow" becomes the day's own word.
          gameDayFrom(facts.startsAt, facts.timeZone),
          // Running late opens.
          lateFrom(facts.startsAt, facts.timeZone),
          facts.startsAt,
          ...moves,
        ]
      : [];
  return [...new Set([...live, editedUntil(facts)])]
    .filter((at) => at > now)
    .sort((a, b) => a - b);
}

type Sql = Pick<SqlStorage, "exec">;

/** What is stored of a game, as `ticketState` takes it. */
export function ticketFacts(
  sql: Sql,
  game: CardGame,
  now = Date.now() / 1000,
): TicketFacts {
  const settings = gameSettings(sql, game.team_id);
  const bench = benchCount(sql, game.id);
  const one = <T extends Record<string, SqlStorageValue>>(query: string) =>
    sql.exec<T>(query, game.id).one();
  // What the ticket said before: the oldest move still news that was made after it went up.
  const was = sql
    .exec<{ since: number; from: number }>(
      "SELECT c.at AS since, CAST(c.before AS INTEGER) AS \"from\" FROM game_changes c JOIN posts p ON p.id = ? WHERE c.game_id = ? AND c.field = 'time' AND c.at > ? AND p.message_id IS NOT NULL AND c.at * 1000 > p.publish_at ORDER BY c.at, c.id LIMIT 1",
      cardPostId(game.id),
      game.id,
      now - MOVED_FOR,
    )
    .toArray()[0];
  return {
    practice: game.kind === "practice",
    status: game.status,
    startsAt: game.starts_at,
    endsAt: game.ends_at,
    timeZone: game.time_zone,
    moved:
      game.moved_at && was && was.from !== game.starts_at
        ? { at: game.moved_at, from: was.from, since: was.since }
        : null,
    rinkWas: sql
      .exec<{ before: string }>(
        "SELECT before FROM game_changes WHERE game_id = ? AND field = 'rink' AND COALESCE(before, '') <> '' AND at > ? ORDER BY at, id LIMIT 1",
        game.id,
        now - MOVED_FOR,
      )
      .toArray()[0]?.before,
    // The first rink a game gets is news, not a move.
    rinkMovedAt: one<{ at: number | null }>(
      "SELECT MAX(at) AS at FROM game_changes WHERE game_id = ? AND field = 'rink' AND COALESCE(before, '') <> ''",
    ).at,
    answers: one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM availability WHERE game_id = ?",
    ).n,
    skaters: bench.skaters,
    goalies: bench.goalies,
    needs: { players: settings.min_dressed, goalies: settings.goalies },
    linesOut: readRoster(sql, game.id)?.publishedSlots
      ? one<{ at: number | null }>(
          "SELECT published_at AS at FROM rosters WHERE game_id = ?",
        ).at
      : null,
    // A finished game's room is of no use to anyone reading later.
    room: now < game.ends_at ? (teamRoom(sql, game.id, now)?.label ?? "") : "",
    filled:
      one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM sub_ask_people p JOIN sub_asks a ON a.id = p.ask_id JOIN availability v ON v.game_id = a.game_id AND v.person_id = p.person_id WHERE a.game_id = ? AND a.kind = 'goalie' AND p.state = 'accepted' AND v.status = 'in'",
      ).n > 0,
    // Nothing stores this choice yet.
    sheet:
      one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM game_player_stats s JOIN games g ON g.provider = s.provider AND g.league_ref = s.league_ref AND g.game_ref = s.game_ref WHERE g.id = ?",
      ).n > 0,
  };
}
