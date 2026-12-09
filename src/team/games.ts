import type { Access } from "../core/access";
import { InputError } from "../errors";
import { withdrawGameOffers } from "./offer-store";
import type { Rank } from "./ranks";
import { gameSettings } from "./settings";
import { localInstant } from "./timing";

type Sql = Pick<SqlStorage, "exec">;

export const GAME_KINDS = ["game", "playoff", "scrimmage", "practice"] as const;
/** A person adds these by hand; a league game's kind is the league's. */
const MANUAL_KINDS = ["game", "scrimmage", "practice"];
const DEFAULT_MINUTES = 75;
const NEAR_SECONDS = 3 * 3600;

export type GameRow = {
  id: string;
  team_id: string;
  provider: string | null;
  league_ref: string | null;
  season_ref: string | null;
  game_ref: string | null;
  starts_at: number;
  ends_at: number;
  time_zone: string;
  local_date: string;
  local_time: string;
  previous_starts_at: number | null;
  moved_at: number | null;
  rink: string;
  opponent: string;
  opponent_ref: string | null;
  opponent_team_id: string | null;
  home: number | null;
  kind: string;
  status: string;
  goals_for: number | null;
  goals_against: number | null;
  decided_in: string | null;
  result: string | null;
  result_source: string | null;
  result_by: string | null;
  source: "league" | "manual";
  edited: string;
  note: string;
  locker_room: string;
  jersey: string | null;
  league_hash: string | null;
  missing_syncs: number;
  time_issue: string | null;
  roll_call_confirmed_by: string | null;
  roll_call_confirmed_at: number | null;
  revision: number;
  gameday_revision: number;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
};

/** What a caller may do: managers anywhere, a Captain or Alternate on their own team. */
export type Who = {
  access: Pick<Access, "manager">;
  /** The caller's rank on a team (design 4.4). */
  rank: (teamId: string) => Rank | null;
  actorId: string;
};

const mayWrite = (who: Who, teamId: string) =>
  who.access.manager ||
  who.rank(teamId) === "captain" ||
  who.rank(teamId) === "alternate";

function allow(who: Who, teamId: string) {
  if (!mayWrite(who, teamId))
    throw new InputError(
      "Only a Captain, an Alternate or a manager can change games.",
    );
}

const one = (sql: Sql, id: string) =>
  sql.exec<GameRow>("SELECT * FROM games WHERE id = ?", id).toArray()[0];

function find(sql: Sql, id: string): GameRow {
  const game = one(sql, id);
  if (!game) throw new InputError("Game not found.");
  return game;
}

function teamName(sql: Sql, id: string): string {
  const team = sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id = ?", id)
    .toArray()[0];
  if (!team) throw new InputError("Team not found.", "team");
  return team.name;
}

function change(
  sql: Sql,
  game: string,
  now: number,
  field: string,
  before: unknown,
  after: unknown,
  actor: string,
) {
  sql.exec(
    "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES (?, ?, 'person', ?, ?, ?, ?)",
    game,
    now,
    field,
    before === null || before === undefined ? null : String(before),
    after === null || after === undefined ? null : String(after),
    actor,
  );
}

function text(value: unknown, field: string, max = 120): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > max)
    throw new InputError(`Keep it under ${max} characters.`, field);
  return value.trim();
}

function minutesOf(value: unknown): number {
  if (value === undefined || value === null || value === "")
    return DEFAULT_MINUTES;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 15 ||
    value > 240
  )
    throw new InputError("Length: choose 15–240.", "minutes");
  return value;
}

/** Posts of a game that nothing has sent yet stop; posted ones stay. */
function stopUnposted(sql: Sql, gameId: string) {
  sql.exec(
    "UPDATE posts SET active = 0, revision = revision + 1 WHERE module = 'team' AND message_id IS NULL AND (id LIKE ? OR id LIKE ?)",
    `game:${gameId}:%`,
    `ca:${gameId}:%`,
  );
}

export type NewGame = {
  teamId: string;
  kind?: string;
  /** YYYY-MM-DD in the server time zone. */
  date: string;
  /** HH:mm in the server time zone. */
  time: string;
  /** A time that happens twice: "earlier", "later" or the abbreviation. */
  pick?: string;
  minutes?: number;
  opponent?: string;
  /** A server team: the other team gets the paired row. */
  opponentTeamId?: string;
  rink?: string;
  /** Add although a league game of the team is within three hours. */
  force?: boolean;
};

/**
 * A manual game, and the paired row when the opponent is a server team
 * (design 7.4). Runs in the caller's transaction; posts are planned by the
 * team tick from the stored row.
 */
export function addGame(
  sql: Sql,
  who: Who,
  zone: string,
  now: number,
  input: NewGame,
): GameRow {
  allow(who, input.teamId);
  const name = teamName(sql, input.teamId);
  const kind = input.kind ?? "game";
  if (!MANUAL_KINDS.includes(kind))
    throw new InputError("Choose a kind.", "kind");
  const minutes = minutesOf(input.minutes);
  const startsAt = localInstant(input.date, input.time, zone, input.pick);
  if (startsAt <= now) throw new InputError("In the past.", "time");
  const endsAt = startsAt + minutes * 60;
  const near = sql
    .exec(
      "SELECT 1 FROM games WHERE team_id = ? AND source = 'league' AND status IN ('scheduled','postponed') AND archived_at IS NULL AND ABS(starts_at - ?) < ?",
      input.teamId,
      startsAt,
      NEAR_SECONDS,
    )
    .toArray();
  if (near.length && !input.force)
    throw new InputError("A league game is within 3 hours.", "force");
  let opponent = text(input.opponent, "opponent");
  let pairName: string | null = null;
  if (input.opponentTeamId) {
    if (input.opponentTeamId === input.teamId)
      throw new InputError("Choose another team.", "opponent");
    pairName = teamName(sql, input.opponentTeamId);
    opponent = pairName;
  }
  const rink = text(input.rink, "rink");
  const insert = (teamId: string, versus: string, versusId: string | null) => {
    const id = crypto.randomUUID();
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, rink, opponent,
         opponent_team_id, kind, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?)`,
      id,
      teamId,
      startsAt,
      endsAt,
      zone,
      input.date,
      input.time,
      rink,
      versus,
      versusId,
      kind,
      now,
      now,
    );
    return id;
  };
  const id = insert(input.teamId, opponent, input.opponentTeamId ?? null);
  if (input.opponentTeamId) insert(input.opponentTeamId, name, input.teamId);
  return find(sql, id);
}

export type GameEdit = Partial<
  Pick<
    NewGame,
    | "date"
    | "time"
    | "pick"
    | "minutes"
    | "opponent"
    | "rink"
    | "kind"
    | "force"
  >
> & { note?: string; lockerRoom?: string; jersey?: string | null };

/** The fields a person changes on a league game are remembered so the league cannot overwrite them (design 7.4). */
const LEAGUE_HELD = ["time", "rink", "opponent"];

export function editGame(
  sql: Sql,
  who: Who,
  now: number,
  id: string,
  edit: GameEdit,
): GameRow {
  const game = find(sql, id);
  allow(who, game.team_id);
  if (game.status === "cancelled" || game.archived_at)
    throw new InputError("This game can't be changed.");
  const touched = new Set<string>();
  let startsAt = game.starts_at;
  let { local_date: date, local_time: time } = game;
  let endsAt = game.ends_at;
  if (
    edit.date !== undefined ||
    edit.time !== undefined ||
    edit.minutes !== undefined
  ) {
    date = edit.date ?? date;
    time = edit.time ?? time;
    startsAt = localInstant(date, time, game.time_zone, edit.pick);
    endsAt =
      startsAt +
      (edit.minutes === undefined
        ? game.ends_at - game.starts_at
        : minutesOf(edit.minutes) * 60);
    if (startsAt !== game.starts_at && startsAt <= now)
      throw new InputError("In the past.", "time");
    if (startsAt !== game.starts_at) touched.add("time");
    if (endsAt - startsAt !== game.ends_at - game.starts_at)
      touched.add("minutes");
  }
  const set: Record<string, string | number | null> = {};
  if (touched.has("time")) {
    set.starts_at = startsAt;
    set.local_date = date;
    set.local_time = time;
    set.previous_starts_at = game.starts_at;
    set.moved_at = now;
  }
  if (touched.has("time") || touched.has("minutes")) set.ends_at = endsAt;
  for (const [key, field, max] of [
    ["rink", "rink", 120],
    ["opponent", "opponent", 120],
    ["note", "note", 500],
    ["lockerRoom", "locker_room", 120],
  ] as const) {
    const given = edit[key];
    if (given === undefined) continue;
    const value = text(given, key, max);
    if (value !== game[field]) {
      set[field] = value;
      touched.add(key);
    }
  }
  if (touched.has("opponent")) set.opponent_team_id = null;
  if (edit.jersey !== undefined) {
    if (edit.jersey !== null && !["dark", "light"].includes(edit.jersey))
      throw new InputError("Choose dark or light.", "jersey");
    if (edit.jersey !== game.jersey) {
      set.jersey = edit.jersey;
      touched.add("jersey");
    }
  }
  if (edit.kind !== undefined && edit.kind !== game.kind) {
    if (game.source === "league" || !MANUAL_KINDS.includes(edit.kind))
      throw new InputError("Choose a kind.", "kind");
    set.kind = edit.kind;
    touched.add("kind");
  }
  if (!Object.keys(set).length) return game;
  if (game.source === "league") {
    const held = new Set<string>(JSON.parse(game.edited) as string[]);
    for (const field of touched)
      if (LEAGUE_HELD.includes(field)) held.add(field);
    set.edited = JSON.stringify([...held]);
  }
  set.updated_at = now;
  set.revision = game.revision + 1;
  const columns = Object.keys(set);
  sql.exec(
    `UPDATE games SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`,
    ...columns.map((column) => set[column]),
    id,
  );
  if (touched.has("time")) withdrawGameOffers(sql, id, now);
  const before = game as unknown as Record<string, unknown>;
  for (const [field, column] of [
    ["time", "starts_at"],
    ["rink", "rink"],
    ["opponent", "opponent"],
    ["note", "note"],
    ["lockerRoom", "locker_room"],
    ["jersey", "jersey"],
    ["kind", "kind"],
  ] as const)
    if (touched.has(field))
      change(sql, id, now, field, before[column], set[column], who.actorId);
  if (touched.has("minutes"))
    change(
      sql,
      id,
      now,
      "minutes",
      (game.ends_at - game.starts_at) / 60,
      (endsAt - startsAt) / 60,
      who.actorId,
    );
  return find(sql, id);
}

/** Any game can be cancelled; unpublished posts stop (design 7.6). */
export function cancelGame(
  sql: Sql,
  who: Who,
  now: number,
  id: string,
): GameRow {
  const game = find(sql, id);
  allow(who, game.team_id);
  if (game.status === "cancelled") return game;
  if (game.status === "final" || game.status === "forfeit")
    throw new InputError("This game is over.");
  // On a league game the cancel is a person's edit: the league cannot undo it (design 5.8).
  const edited = JSON.stringify([
    ...new Set([...(JSON.parse(game.edited) as string[]), "status"]),
  ]);
  sql.exec(
    `UPDATE games SET status = 'cancelled', revision = revision + 1, updated_at = ?${game.source === "league" ? ", edited = ?" : ""} WHERE id = ?`,
    now,
    ...(game.source === "league" ? [edited] : []),
    id,
  );
  change(sql, id, now, "status", game.status, "cancelled", who.actorId);
  stopUnposted(sql, id);
  withdrawGameOffers(sql, id, now);
  return find(sql, id);
}

/** A cancelled manual game comes back as scheduled; the planner plans its posts again. */
export function restoreGame(
  sql: Sql,
  who: Who,
  now: number,
  id: string,
): GameRow {
  const game = find(sql, id);
  allow(who, game.team_id);
  if (game.status !== "cancelled" || game.source !== "manual")
    throw new InputError("Only a cancelled manual game can be restored.");
  sql.exec(
    "UPDATE games SET status = 'scheduled', revision = revision + 1, updated_at = ? WHERE id = ?",
    now,
    id,
  );
  change(sql, id, now, "status", "cancelled", "scheduled", who.actorId);
  return find(sql, id);
}

const GAME_DEPENDENTS = ["availability", "availability_log", "nudges"];
const tableExists = (sql: Sql, name: string) =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name = ?", name).toArray()
    .length > 0;

/**
 * Only a manual game with nothing posted is deleted (design 7.4). Its planned
 * post rows and pending notices are retired in the same transaction, so no post
 * kind renders a game that is gone.
 */
export function deleteGame(sql: Sql, who: Who, id: string) {
  const game = find(sql, id);
  allow(who, game.team_id);
  if (game.source !== "manual")
    throw new InputError("A league game can only be cancelled.");
  const posted = sql
    .exec(
      "SELECT 1 FROM posts WHERE module = 'team' AND message_id IS NOT NULL AND (id LIKE ? OR id LIKE ?)",
      `game:${id}:%`,
      `ca:${id}:%`,
    )
    .toArray();
  if (posted.length)
    throw new InputError("Posted games can only be cancelled.");
  stopUnposted(sql, id);
  sql.exec(
    "DELETE FROM notices WHERE id LIKE ? OR id LIKE ? OR id LIKE ?",
    `game:${id}:%`,
    `lineup:${id}:%`,
    `ca:${id}:%`,
  );
  for (const table of GAME_DEPENDENTS)
    if (tableExists(sql, table))
      sql.exec(`DELETE FROM ${table} WHERE game_id = ?`, id);
  sql.exec("DELETE FROM game_changes WHERE game_id = ?", id);
  sql.exec("DELETE FROM games WHERE id = ?", id);
  withdrawGameOffers(sql, id, Math.floor(Date.now() / 1000));
}

/**
 * A team is deleted only when none of its games is still to be played; its
 * finished and cancelled games go with it, and another team's row that named it
 * as the opponent keeps the opponent's name (design: silent, so the history
 * follows the team). Runs in the caller's transaction.
 */
export function removeTeamGames(sql: Sql, teamId: string) {
  if (!tableExists(sql, "games")) return;
  const open = sql
    .exec(
      "SELECT 1 FROM games WHERE team_id = ? AND status IN ('scheduled','postponed') AND archived_at IS NULL LIMIT 1",
      teamId,
    )
    .toArray();
  if (open.length)
    throw new InputError("Finish or cancel this team's games first.");
  const ids = sql
    .exec<{ id: string }>("SELECT id FROM games WHERE team_id = ?", teamId)
    .toArray()
    .map((row) => row.id);
  for (const id of ids) {
    stopUnposted(sql, id);
    sql.exec(
      "DELETE FROM notices WHERE id LIKE ? OR id LIKE ? OR id LIKE ?",
      `game:${id}:%`,
      `lineup:${id}:%`,
      `ca:${id}:%`,
    );
    for (const table of GAME_DEPENDENTS)
      if (tableExists(sql, table))
        sql.exec(`DELETE FROM ${table} WHERE game_id = ?`, id);
    sql.exec("DELETE FROM game_changes WHERE game_id = ?", id);
  }
  sql.exec(
    "UPDATE games SET opponent_team_id = NULL WHERE opponent_team_id = ?",
    teamId,
  );
  sql.exec("DELETE FROM games WHERE team_id = ?", teamId);
  sql.exec("DELETE FROM team_game_settings WHERE team_id = ?", teamId);
}

/** The teams a caller reads games of: every team for a manager, else those they are Captain or Alternate of. */
export function readableTeams(sql: Sql, who: Who): string[] {
  const ids = sql
    .exec<{ id: string }>("SELECT id FROM teams ORDER BY name")
    .toArray()
    .map((row) => row.id);
  return who.access.manager ? ids : ids.filter((id) => mayWrite(who, id));
}

export type GameFilter = {
  team?: string;
  /** The season reference; empty for manual games only. */
  season?: string;
  when?: "upcoming" | "past";
};

const withSettings = (sql: Sql, game: GameRow) => ({
  ...game,
  edited: JSON.parse(game.edited) as string[],
  settings: gameSettings(sql, game.team_id),
});

/** `/api/team/games` (design 15.6). Archived games stay out of the default view. */
export function listGames(sql: Sql, who: Who, now: number, filter: GameFilter) {
  const teams = readableTeams(sql, who);
  if (filter.team && !teams.includes(filter.team))
    throw new InputError(
      "Only a Captain, an Alternate or a manager can see games.",
    );
  if (!teams.length && !who.access.manager)
    throw new InputError(
      "Only a Captain, an Alternate or a manager can see games.",
    );
  const scope = filter.team ? [filter.team] : teams;
  const where = [`team_id IN (${scope.map(() => "?").join(",")})`];
  const values: (string | number)[] = [...scope];
  if (filter.season !== undefined) {
    where.push(filter.season ? "season_ref = ?" : "season_ref IS NULL");
    if (filter.season) values.push(filter.season);
  }
  if (filter.when !== "past") where.push("archived_at IS NULL");
  if (filter.when) {
    where.push(filter.when === "past" ? "ends_at < ?" : "ends_at >= ?");
    values.push(now);
  }
  return sql
    .exec<GameRow>(
      `SELECT * FROM games WHERE ${where.join(" AND ")} ORDER BY starts_at ${filter.when === "past" ? "DESC" : "ASC"}, id LIMIT 300`,
      ...values,
    )
    .toArray()
    .map((game) => ({ ...game, edited: JSON.parse(game.edited) as string[] }));
}

/** `/api/team/game` (design 15.6): the game, its change history and the team's settings. */
export function readGame(sql: Sql, who: Who, id: string) {
  const game = find(sql, id);
  if (!mayWrite(who, game.team_id))
    throw new InputError(
      "Only a Captain, an Alternate or a manager can see games.",
    );
  return {
    ...withSettings(sql, game),
    changes: sql
      .exec(
        "SELECT at, source, field, before, after, actor_id FROM game_changes WHERE game_id = ? ORDER BY id",
        id,
      )
      .toArray(),
  };
}

/** `/api/team/overview` (design 15.6): the teams the caller is on, with their rank and the next game. */
export function overview(sql: Sql, who: Who, now: number) {
  const teams = sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams ORDER BY name",
    )
    .toArray();
  return {
    manager: who.access.manager,
    teams: teams.flatMap((team) => {
      const rank = who.rank(team.id);
      if (!rank) return [];
      const next =
        sql
          .exec(
            "SELECT id, starts_at, opponent, rink, kind, status FROM games WHERE team_id = ? AND archived_at IS NULL AND status IN ('scheduled','postponed') AND ends_at >= ? ORDER BY starts_at LIMIT 1",
            team.id,
            now,
          )
          .toArray()[0] ?? null;
      return [{ ...team, rank, next }];
    }),
  };
}
