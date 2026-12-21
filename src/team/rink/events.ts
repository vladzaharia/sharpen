import type { RinkEvent } from "../../stick-puck/types";
import { officialRoomChanged } from "./apply";
import { postedRoom } from "./assignment";
import { type MatchResult, matchEvents } from "./match";

/**
 * The rink events of a team's linked rink teams, and which game each belongs to. `applyRinkEvents` is the one
 * writer of `game_rink_events` outside a link change and a person's pick; it runs in the Workshop's transaction.
 * Room changes refresh private views immediately. Only rink apply writes the staff schedule.
 */
type Sql = Pick<SqlStorage, "exec">;

/** Stored events older than this are dropped. */
const KEEP_SECONDS = 60 * 86400;

type LinkRow = { team_id: string; company: string; rink_team_id: number };
type EventRow = {
  team_id: string;
  company: string;
  event_id: string;
  game_id: string | null;
  locker_room: string | null;
  rink: string;
  sheet: string;
  starts_at: number;
  matched: "auto" | "person" | null;
  gone_at: number | null;
};
type GameRow = {
  id: string;
  rink: string;
  starts_at: number;
  status: string;
  time_zone: string;
};

export type ApplyInput = {
  /** Epoch seconds. */
  now: number;
  /** The zone for "the same local date" of a team with no game to read it from. */
  zone: string;
  events: RinkEvent[];
  /** Per company: whether its games were ever fetched, so an event missing from the read is known to have left. */
  fetched: Record<string, boolean>;
};
export type ApplySummary = {
  teams: number;
  matched: number;
  ties: number;
  unmatched: number;
  gone: number;
};

const companyOf = (id: string) => id.slice(0, Math.max(id.indexOf(":"), 0));

/** Matches the read events to each linked team's games and stores the answer. A second call with the same input changes nothing. */
export function applyRinkEvents(sql: Sql, input: ApplyInput): ApplySummary {
  const summary: ApplySummary = {
    teams: 0,
    matched: 0,
    ties: 0,
    unmatched: 0,
    gone: 0,
  };
  const links = sql
    .exec<LinkRow>(
      "SELECT team_id, company, rink_team_id FROM team_rink_teams WHERE team_id IN (SELECT id FROM teams WHERE archived_at IS NULL)",
    )
    .toArray();
  const teams = new Map<string, LinkRow[]>();
  for (const link of links)
    teams.set(link.team_id, [...(teams.get(link.team_id) ?? []), link]);
  for (const [teamId, own] of teams) {
    summary.teams++;
    const result = applyTeam(sql, input, teamId, own);
    summary.matched += result.matched.length;
    summary.ties += result.ties.length;
    summary.unmatched += result.unmatched.length;
    summary.gone += result.gone;
  }
  sql.exec(
    "DELETE FROM game_rink_events WHERE starts_at < ?",
    input.now - KEEP_SECONDS,
  );
  return summary;
}

function applyTeam(
  sql: Sql,
  input: ApplyInput,
  teamId: string,
  links: LinkRow[],
): MatchResult & { gone: number } {
  const ids = (company: string) =>
    new Set(
      links.filter((l) => l.company === company).map((l) => l.rink_team_id),
    );
  const sideOf = (event: RinkEvent): "home" | "away" | null => {
    const own = ids(companyOf(event.id));
    if (event.home.id !== null && own.has(event.home.id)) return "home";
    if (event.away.id !== null && own.has(event.away.id)) return "away";
    return null;
  };
  const mine = input.events.filter((event) => sideOf(event) !== null);
  const seen = new Set(mine.map((event) => event.id));
  const stored = new Map(
    sql
      .exec<EventRow>(
        "SELECT team_id, company, event_id, game_id, rink, sheet, locker_room, starts_at, matched, gone_at FROM game_rink_events WHERE team_id = ? ORDER BY gone_at IS NOT NULL, event_id",
        teamId,
      )
      .toArray()
      .map((row) => [row.event_id, row]),
  );
  const games = sql
    .exec<GameRow>(
      "SELECT id, rink, starts_at, status, time_zone FROM games WHERE team_id = ? AND archived_at IS NULL ORDER BY starts_at, id",
      teamId,
    )
    .toArray();
  const venues = new Map(games.map((game) => [game.id, game.rink]));
  const previousRoom = (row?: EventRow) =>
    row?.gone_at === null && row.game_id
      ? postedRoom(
          venues.get(row.game_id) ?? "",
          row.rink,
          row.sheet,
          row.locker_room,
        )
      : null;
  // An event that left the read while its company's games are known has gone; its game keeps its values and may take a new event.
  const leaving = [...stored.values()].filter(
    (row) =>
      !seen.has(row.event_id) &&
      row.gone_at === null &&
      row.starts_at >= input.now &&
      input.fetched[row.company] === true,
  );
  const leavingIds = new Set(leaving.map((row) => row.event_id));
  const held: Record<string, string> = {};
  const used = new Set<string>();
  // Absent events that stay (they started already) keep their game.
  for (const row of stored.values())
    if (
      !seen.has(row.event_id) &&
      !leavingIds.has(row.event_id) &&
      row.gone_at === null &&
      row.game_id &&
      venues.has(row.game_id)
    )
      used.add(row.game_id);
  for (const event of mine) {
    const row = stored.get(event.id);
    if (
      row?.game_id &&
      venues.has(row.game_id) &&
      !used.has(row.game_id) &&
      !(
        row.gone_at !== null &&
        [...stored.values()].some(
          (other) =>
            other !== row &&
            other.gone_at === null &&
            other.game_id === row.game_id,
        )
      )
    ) {
      held[event.id] = row.game_id;
      used.add(row.game_id);
    }
  }
  const result = matchEvents({
    // The team's own zone: its latest game's.
    zone: games.at(-1)?.time_zone ?? input.zone,
    events: mine.map((event) => ({ id: event.id, startsAt: event.startsAt })),
    games: games
      .filter(
        (game) =>
          (game.status === "scheduled" || game.status === "postponed") &&
          !used.has(game.id),
      )
      .map((game) => ({ id: game.id, startsAt: game.starts_at })),
    held,
  });
  const gameOf = new Map(result.matched.map((m) => [m.eventId, m]));
  const tieOf = new Map(result.ties.map((t) => [t.eventId, t.gameIds]));
  const changedRooms = new Set<string>();
  for (const row of leaving)
    if (row.game_id && previousRoom(row)) changedRooms.add(row.game_id);
  // Free every game an event gives up first, so no two live rows ever meet on one game.
  for (const event of mine) {
    const was = stored.get(event.id)?.game_id ?? null;
    const now = gameOf.get(event.id)?.gameId ?? null;
    if (was && was !== now)
      sql.exec(
        "UPDATE game_rink_events SET game_id = NULL WHERE team_id = ? AND event_id = ?",
        teamId,
        event.id,
      );
  }
  for (const row of leaving)
    sql.exec(
      "UPDATE game_rink_events SET gone_at = ? WHERE team_id = ? AND event_id = ?",
      input.now,
      teamId,
      row.event_id,
    );
  for (const event of mine) {
    const match = gameOf.get(event.id);
    const before = stored.get(event.id);
    const side = sideOf(event) as "home" | "away";
    const mine_ = event[side];
    const other = event[side === "home" ? "away" : "home"];
    const old = previousRoom(before);
    const next = match
      ? postedRoom(
          venues.get(match.gameId) ?? "",
          event.rink,
          event.sheet,
          mine_.lockerRoom,
        )
      : null;
    if (before?.game_id !== match?.gameId || old !== next) {
      if (old && before?.game_id) changedRooms.add(before.game_id);
      if (next && match) changedRooms.add(match.gameId);
    }
    sql.exec(
      `INSERT INTO game_rink_events (team_id, company, event_id, game_id, side, starts_at, ends_at, rink, sheet, locker_room, opponent, changed_at, fetched_at, matched, tie, gone_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(team_id, company, event_id) DO UPDATE SET game_id = excluded.game_id, side = excluded.side,
         starts_at = excluded.starts_at, ends_at = excluded.ends_at, rink = excluded.rink, sheet = excluded.sheet,
         locker_room = excluded.locker_room, opponent = excluded.opponent, changed_at = excluded.changed_at,
         fetched_at = excluded.fetched_at, matched = excluded.matched, tie = excluded.tie, gone_at = NULL`,
      teamId,
      companyOf(event.id),
      event.id,
      match?.gameId ?? null,
      side,
      event.startsAt,
      event.endsAt,
      event.rink,
      event.sheet,
      mine_.lockerRoom,
      other.name,
      event.changedAt,
      event.fetchedAt,
      match
        ? match.how === "sticky"
          ? (before?.matched ?? "auto")
          : "auto"
        : null,
      tieOf.has(event.id) ? JSON.stringify(tieOf.get(event.id)) : null,
    );
  }
  for (const gameId of changedRooms)
    officialRoomChanged(sql, gameId, input.now);
  return { ...result, gone: leaving.length };
}
