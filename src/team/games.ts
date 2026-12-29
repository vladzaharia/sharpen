import { WRITE_REFUSAL } from "../copy";
import type { Access } from "../core/access";
import type { Core } from "../core/module";
import { postDelivery } from "../core/post-state";
import { teamPostChannel } from "../core/slots";
import { InputError } from "../errors";
import { requestReconfirm } from "./availability";
import { forgetTeamHandovers } from "./captain/handover-store";
import { forgetTeamQuestions } from "./captain/question-store";
import { opponentLogoPaths } from "./card";
import { lineDue, lineTakenBack, newDate } from "./change-notices";
import { holdForReview } from "./coaching/review-hold";
import { recountGame, recountTeamPeople } from "./discipline";
import { forgetTeamEvents } from "./events";
import { gameCounts, gameRoster, publishedLineup } from "./gameday-home";
import { noteGoneGame } from "./gone-games";
import { seasonRemoved } from "./league/active";
import { checkedToday } from "./league/jobs";
import { LOCKER_ROOM_MAX, OPPONENT_MAX, RINK_MAX } from "./limits";
import { lacksGoalie, listSeats } from "./list-seats";
import {
  forgetUnsent,
  NIGHT_LEAD,
  queueCancelled,
  queueGameDayEdits,
  queueMoved,
  toldIds,
  toldPlayers,
} from "./nudges";
import { withdrawGameOffers } from "./offer-store";
import { evaluatePeople, gamePeople } from "./penalties";
import { cardOpensAt, gameSeasonStarted } from "./posts";
import { effectiveRank, type Rank, type RankRoles } from "./ranks";
import { restorable } from "./restorable";
import { mayEnterResult, resultSummary } from "./result";
import type { Provenance } from "./rink/provenance";
import { releaseTyped } from "./rink/provenance";
import type { SeasonRow } from "./season";
import { seasonKey, seasonName } from "./season-label";
import { gameSettings } from "./settings";
import { forgetTeamReceipts } from "./smartmatch/receipts";
import { forgetTeam, markDirty } from "./smartmatch/store";
import { forgetGameAsks } from "./sub-asks";
import { type MarkRow, opponentMark, teamMark, teamMarks } from "./team-marks";
import { gameWords } from "./ticket/week";
import { localInstant, quietAdjust } from "./timing";
import { maximums } from "./waitlist";
import { forgetWhoComes } from "./who-comes/store";

type Sql = Pick<SqlStorage, "exec">;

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
  /** Where the shown time, rink and locker room last came from, and when (epoch seconds). */
  time_by: Provenance;
  rink_by: Provenance;
  locker_by: Provenance;
  time_at: number | null;
  rink_at: number | null;
  locker_at: number | null;
  jersey: string | null;
  dress_minutes: number | null;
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

/** The one way a caller becomes a `Who`, on the web and in Discord. */
export function gameWho(
  sql: Sql,
  roles: RankRoles,
  access: Pick<Access, "manager">,
  actor: { id: string; roles?: string[] },
): Who {
  const person = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      actor.id,
    )
    .toArray()[0]?.person_id;
  return {
    access,
    actorId: actor.id,
    rank: (teamId) =>
      person ? effectiveRank(sql, roles, person, teamId, actor.roles) : null,
  };
}

export const mayWrite = (who: Who, teamId: string) =>
  who.access.manager ||
  who.rank(teamId) === "captain" ||
  who.rank(teamId) === "alternate";

/** The one guard for writing a team's games and game settings. */
export function allow(who: Who, teamId: string) {
  if (!mayWrite(who, teamId)) throw new InputError(WRITE_REFUSAL);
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

function text(value: unknown, field: string, max: number): string {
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
    "UPDATE posts SET active = 0, revision = revision + 1 WHERE module = 'team' AND message_id IS NULL AND (substr(id, 1, length(?1)) = ?1 OR substr(id, 1, length(?2)) = ?2)",
    `game:${gameId}:`,
    `ca:${gameId}:`,
  );
}

/** A Captain's notices of this game: sent on, or kept for whoever comes back. */
function forgetCaptainNotices(sql: Sql, gameId: string) {
  sql.exec(
    "DELETE FROM notices WHERE substr(id, 1, length(?1)) = ?1 OR substr(id, 1, length(?2)) = ?2 OR (substr(id, 1, 3) = 'ca:' AND instr(substr(id, 4), ?3) > 0) OR (substr(id, 1, 8) = 'ca-kept:' AND instr(substr(id, 9), ?3) > 0)",
    `ca:${gameId}:`,
    `ca-kept:${gameId}:`,
    `:${gameId}:`,
  );
}

export const CALLED_OFF = ["cancelled", "postponed"];

export const isFinalStatus = (status: string) =>
  status === "final" || status === "forfeit";

/** What a subscriber to a game change is told. `before` is the row as it was. */
export type GameChange = {
  sql: Sql;
  gameId: string;
  before: GameRow;
  game: GameRow;
  now: number;
  /** Called off (cancelled or postponed), restored, or a new start time. */
  kind: "called-off" | "restored" | "moved";
};
type Listener = (change: GameChange) => void;
const listeners: Listener[] = [];
/**
 * Called inside the transaction of every game change, once per change, so a
 * subscriber's own writes commit or roll back with it. Returns the undo.
 */
export function onGameChanged(listener: Listener): () => void {
  listeners.push(listener);
  return () => {
    const at = listeners.indexOf(listener);
    if (at !== -1) listeners.splice(at, 1);
  };
}
/** A throwing subscriber rolls the whole change back, on purpose: the module must never commit a change with a part of it out of step. */
const emit = (change: GameChange) => {
  for (const listener of [...listeners]) listener(change);
};

/** The DMs of a change go to players only once the game's season has started (design 7.5). */
const seasonStarted = (sql: Sql, game: GameRow) =>
  game.season_ref === null ||
  sql
    .exec(
      "SELECT 1 FROM league_seasons WHERE provider = ? AND league_ref = ? AND season_ref = ? AND started_at IS NOT NULL AND removed_at IS NULL",
      game.provider,
      game.league_ref,
      game.season_ref,
    )
    .toArray().length > 0;

/**
 * The one place every game change goes through (design 7.6): a person's edit, a
 * league apply, a cancel and a restore. `before` is the row as it was; the game
 * is read again. It runs in the caller's transaction and writes only what the
 * change implies, so a repeat of the same change adds nothing.
 * - Called off: unposted posts and every pending DM of the game stop, open sub
 *   asks end, and In and Maybe players get the Cancelled DM.
 * - Restored: the posts the cancel stopped come back through the planner, and the
 *   cancelled DMs not yet sent are withdrawn. Answers stand and nobody is asked again.
 * - Moved: unposted cards are planned again for the new time by the planner, a
 *   posted one keeps its message and shows the Moved line; In and Maybe players get
 *   the Moved DM. A different date asks every answer again, the same day keeps them.
 * Posts of the game re-render in every case.
 */
export function onChanged(
  sql: Sql,
  gameId: string,
  before: GameRow,
  now: number,
) {
  const game = one(sql, gameId);
  if (!game) return;
  // A game that becomes final, stops being final or changes its result changes what the lineup model learns.
  if (
    (isFinalStatus(game.status) || isFinalStatus(before.status)) &&
    ["game", "playoff"].some((k) => k === game.kind || k === before.kind) &&
    (game.status !== before.status ||
      game.kind !== before.kind ||
      game.goals_for !== before.goals_for ||
      game.goals_against !== before.goals_against ||
      game.result !== before.result ||
      game.decided_in !== before.decided_in ||
      game.starts_at !== before.starts_at)
  )
    markDirty(sql, game.team_id, now);
  recountGame(sql, gameId, now);
  const told = messagesOf(sql, before, game, now);
  const live = game.status === "scheduled";
  const restored = CALLED_OFF.includes(before.status) && live;
  if (before.status === "scheduled" && CALLED_OFF.includes(game.status)) {
    stopUnposted(sql, gameId);
    forgetUnsent(sql, gameId);
    sql.exec(
      "DELETE FROM notices WHERE substr(id, 1, length(?1)) = ?1 OR substr(id, 1, length(?2)) = ?2",
      `game:${gameId}:`,
      `lineup:${gameId}:`,
    );
    forgetCaptainNotices(sql, gameId);
    emit({ sql, gameId, before, game, now, kind: "called-off" });
    if (told === "called-off") {
      queueCancelled(sql, gameId);
      lineDue(sql, gameId);
    }
    return rerender(sql, gameId);
  }
  if (restored)
    sql.exec(
      "DELETE FROM notices WHERE substr(id, 1, length(?1)) = ?1",
      `game:${gameId}:cancelled:`,
    );
  if (restored) lineTakenBack(sql, gameId);
  // A postponed game that returns at another time is a move as well as a restore.
  if (live && game.starts_at !== before.starts_at) {
    sql.exec(
      // A ticket left alone two weeks after the old date is edited again.
      "UPDATE posts SET expires_at = ?, active = CASE WHEN message_id IS NOT NULL AND last_error IS NULL THEN 1 ELSE active END WHERE module = 'team' AND id = ?",
      game.starts_at * 1000,
      `game:${gameId}:card`,
    );
    // An unposted card is planned again for the new time, quiet hours included.
    sql.exec(
      "DELETE FROM posts WHERE module = 'team' AND id = ? AND message_id IS NULL AND last_error IS NULL AND attempts = 0",
      `game:${gameId}:card`,
    );
    emit({ sql, gameId, before, game, now, kind: "moved" });
    const again = game.local_date !== before.local_date;
    // The new date of a postponed game is said by its new ticket, which rings the team.
    const dated = before.status === "postponed" && again;
    if (told === "moved" && !dated) {
      queueMoved(sql, gameId, again);
      lineDue(sql, gameId);
    }
    if (again) requestReconfirm(sql, gameId);
    if (dated) newDate(sql, gameId, `Postponed: ${gameWords(before)}`);
  } else if (told === "moved") {
    queueMoved(sql, gameId, false);
    lineDue(sql, gameId);
  } else if (restored) {
    emit({ sql, gameId, before, game, now, kind: "restored" });
  }
  rerender(sql, gameId);
  queueGameDayEdits(sql, gameId);
}

/**
 * The message a change of a game sends to its players, if any: the one condition
 * of `onChanged` and `toldBy`. `game` is the row as the change leaves it.
 */
function messagesOf(
  sql: Sql,
  before: GameRow,
  game: GameRow,
  now: number,
): "called-off" | "moved" | null {
  if (game.starts_at <= now || !seasonStarted(sql, game)) return null;
  if (before.status === "scheduled" && CALLED_OFF.includes(game.status))
    return "called-off";
  const newRink = !!before.rink && !!game.rink && before.rink !== game.rink;
  return game.status === "scheduled" &&
    (game.starts_at !== before.starts_at || newRink)
    ? "moved"
    : null;
}

/**
 * Who hears of a change that leaves this game with `will`'s start and status:
 * the players who are messaged, and whether a card already out is redrawn.
 */
export function toldBy(
  sql: Sql,
  gameId: string,
  now: number,
  will: { startsAt?: number; status?: string },
) {
  const game = one(sql, gameId);
  const next = game && {
    ...game,
    starts_at: will.startsAt ?? game.starts_at,
    status: will.status ?? game.status,
  };
  return {
    players:
      game && next && messagesOf(sql, game, next, now)
        ? toldPlayers(sql, gameId)
        : 0,
    channel:
      sql
        .exec(
          "SELECT 1 FROM posts WHERE module = 'team' AND id = ? AND message_id IS NOT NULL",
          `game:${gameId}:card`,
        )
        .toArray().length > 0,
  };
}

/** How many players hear of these games taking new starts, each counted once. */
export function toldByMoves(
  sql: Sql,
  moves: { gameId: string; to: number }[],
  now: number,
) {
  const players = new Set<string>();
  for (const move of moves) {
    const game = one(sql, move.gameId);
    if (game && messagesOf(sql, game, { ...game, starts_at: move.to }, now))
      for (const id of toldIds(sql, move.gameId)) players.add(id);
  }
  return players.size;
}

/** Posts of the game re-render after every change. */
export function rerender(sql: Sql, gameId: string) {
  sql.exec(
    "UPDATE posts SET revision = revision + 1 WHERE module = 'team' AND (substr(id, 1, length(?1)) = ?1 OR substr(id, 1, length(?2)) = ?2)",
    `game:${gameId}:`,
    `ca:${gameId}:`,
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
  lockerRoom?: string;
  dressMinutes?: number | null;
  /** Add although a league game of the team is within three hours. */
  force?: boolean;
};

function dressOf(minutes: number | null) {
  if (
    minutes !== null &&
    (!Number.isInteger(minutes) || minutes < 0 || minutes > 180)
  )
    throw new InputError("Enter 0 to 180 whole minutes.", "dressMinutes");
  return minutes;
}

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
  if (startsAt <= now) throw new InputError("That time has passed.", "time");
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
  let opponent = text(input.opponent, "opponent", OPPONENT_MAX);
  let pairName: string | null = null;
  if (input.opponentTeamId) {
    if (input.opponentTeamId === input.teamId)
      throw new InputError("Choose another team.", "opponent");
    // The game lands on that team's schedule too.
    allow(who, input.opponentTeamId);
    pairName = teamName(sql, input.opponentTeamId);
    opponent = pairName;
  }
  const rink = text(input.rink, "rink", RINK_MAX);
  const locker = text(input.lockerRoom, "lockerRoom", LOCKER_ROOM_MAX);
  const dress = dressOf(input.dressMinutes ?? null);
  const insert = (teamId: string, versus: string, versusId: string | null) => {
    const id = crypto.randomUUID();
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, rink, opponent,
         opponent_team_id, kind, source, time_by, rink_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', 'person', 'person', ?, ?)`,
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
  // A locker room and a dress time are one side's: the paired row keeps its own.
  if (locker)
    sql.exec(
      "UPDATE games SET locker_room = ?, locker_by = 'person', locker_at = ? WHERE id = ?",
      locker,
      now,
      id,
    );
  if (dress !== null)
    sql.exec("UPDATE games SET dress_minutes = ? WHERE id = ?", dress, id);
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
> & {
  note?: string;
  lockerRoom?: string;
  jersey?: string | null;
  dressMinutes?: number | null;
};

/** The fields a person changes on a league game are remembered so the league cannot overwrite them (design 7.4). */
const LEAGUE_HELD = ["time", "rink", "opponent"];

function allowRescheduling(sql: Sql, game: GameRow) {
  if (
    game.provider &&
    game.league_ref &&
    game.season_ref &&
    seasonRemoved(sql, game.provider, game.league_ref, game.season_ref)
  )
    throw new InputError("Restore the season first.");
}

export function editGame(
  sql: Sql,
  who: Who,
  now: number,
  id: string,
  edit: GameEdit,
): GameRow {
  const game = find(sql, id);
  allow(who, game.team_id);
  if (CALLED_OFF.includes(game.status) || game.archived_at)
    throw new InputError("This game can’t be changed.");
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
      throw new InputError("That time has passed.", "time");
    if (startsAt !== game.starts_at) touched.add("time");
    if (endsAt - startsAt !== game.ends_at - game.starts_at)
      touched.add("minutes");
    if (touched.size) allowRescheduling(sql, game);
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
    ["rink", "rink", RINK_MAX],
    ["opponent", "opponent", OPPONENT_MAX],
    ["note", "note", 500],
    ["lockerRoom", "locker_room", LOCKER_ROOM_MAX],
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
  if (
    edit.dressMinutes !== undefined &&
    edit.dressMinutes !== game.dress_minutes
  ) {
    set.dress_minutes = dressOf(edit.dressMinutes);
    touched.add("dressMinutes");
  }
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
  if (["time", "minutes", "opponent", "kind"].some((f) => touched.has(f)))
    holdForReview(sql, game.team_id, id);
  if (game.source === "league") {
    const held = new Set<string>(JSON.parse(game.edited) as string[]);
    for (const field of touched)
      if (LEAGUE_HELD.includes(field)) held.add(field);
    set.edited = JSON.stringify([...held]);
  }
  // One writer keeps `edited` and the provenance columns in step: what a person typed is theirs, from this moment.
  for (const [key, field] of [
    ["time", "time"],
    ["rink", "rink"],
    ["lockerRoom", "locker"],
  ] as const)
    if (touched.has(key)) {
      set[`${field}_by`] = "person";
      set[`${field}_at`] = now;
    }
  set.updated_at = now;
  set.revision = game.revision + 1;
  const columns = Object.keys(set);
  sql.exec(
    `UPDATE games SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`,
    ...columns.map((column) => set[column]),
    id,
  );
  const before = game as unknown as Record<string, unknown>;
  for (const [field, column] of [
    ["time", "starts_at"],
    ["rink", "rink"],
    ["opponent", "opponent"],
    ["note", "note"],
    ["lockerRoom", "locker_room"],
    ["jersey", "jersey"],
    ["dressMinutes", "dress_minutes"],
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
  releaseTyped(sql, id, touched, now, who.actorId);
  onChanged(sql, id, game, now);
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
  holdForReview(sql, game.team_id, id);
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
  onChanged(sql, id, game, now);
  return find(sql, id);
}

/** Whether a failed post of the game can still be sent: not for a called-off game, nor one whose start is past. */
export const postRetryable = (
  game: Pick<GameRow, "status" | "ends_at">,
  now: number,
) => !CALLED_OFF.includes(game.status) && game.ends_at > now;

/** Queues a failed post of a game again, as Repost does for a session. */
export function retryGamePost(
  sql: Sql,
  who: Who,
  now: number,
  gameId: string,
  key: string,
) {
  const game = find(sql, gameId);
  allow(who, game.team_id);
  const id = `game:${gameId}:${key}`;
  const row = sql
    .exec<{ active: number; attempts: number; last_error: string | null }>(
      "SELECT active, attempts, last_error FROM posts WHERE module = 'team' AND id = ? AND message_id IS NULL",
      id,
    )
    .toArray()[0];
  if (!row) throw new InputError("Post not found.");
  const state = postDelivery({
    error: row.last_error,
    active: row.active,
    attempts: row.attempts,
  });
  if (state === "retrying")
    throw new InputError("This post is still retrying.");
  if (row.active === 1 && row.last_error === null)
    throw new InputError("This post is waiting to be sent.");
  if (state !== "failed") throw new InputError("Post not found.");
  if (!postRetryable(game, now) || !gameSeasonStarted(sql, gameId))
    throw new InputError("This post can no longer be sent.");
  sql.exec(
    "UPDATE posts SET active = 1, attempts = 0, last_error = NULL, next_attempt = ?, revision = revision + 1 WHERE id = ?",
    Math.max(now * 1000, Date.now()) + 1000,
    id,
  );
}

/** A cancelled manual game, or a league game a person cancelled, comes back as scheduled; the planner plans its posts again. */
export function restoreGame(
  sql: Sql,
  who: Who,
  now: number,
  id: string,
): GameRow {
  const game = find(sql, id);
  allow(who, game.team_id);
  const edited = JSON.parse(game.edited) as string[];
  if (!CALLED_OFF.includes(game.status))
    throw new InputError("Only a cancelled or postponed game can be restored.");
  if (!restorable({ status: game.status, source: game.source, edited }))
    throw new InputError("The league cancelled this game.");
  allowRescheduling(sql, game);
  // The league's status applies again from here on.
  sql.exec(
    "UPDATE games SET status = 'scheduled', revision = revision + 1, updated_at = ?, edited = ? WHERE id = ?",
    now,
    JSON.stringify(edited.filter((field) => field !== "status")),
    id,
  );
  change(sql, id, now, "status", game.status, "scheduled", who.actorId);
  onChanged(sql, id, game, now);
  return find(sql, id);
}

const GAME_DEPENDENTS = [
  "availability",
  "availability_log",
  "nudges",
  "rosters",
  "ca_alerts",
  "attendance",
  "game_awards",
  "night_goals",
  "suspension_games",
  "discipline_events",
  "penalties",
  "person_messages",
  "clip_sends",
  "game_rink_events",
  "game_duties",
  "lineup_receipts",
  "lineup_checks",
  "lineup_forecasts",
  "who_comes_looks",
];
export const tableExists = (sql: Sql, name: string) =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name = ?", name).toArray()
    .length > 0;

/** The people with a penalty or an early warning in these games: their counts change when the games go. */
const penaltyPeople = (sql: Sql, games: string[]) =>
  tableExists(sql, "penalties") && tableExists(sql, "discipline_events")
    ? [...new Set(games.flatMap((id) => gamePeople(sql, id)))].sort()
    : [];

function protectAnalysis(sql: Sql, teamId: string, gameId?: string) {
  if (
    tableExists(sql, "hone_jobs") &&
    sql
      .exec(
        "SELECT 1 FROM hone_jobs WHERE team_id=?1 AND (?2 IS NULL OR game_id=?2) AND state IN ('reserved','running','uncertain') LIMIT 1",
        teamId,
        gameId ?? null,
      )
      .toArray().length
  )
    throw new InputError("Settle the film review before deleting.");
}

/** A posted Captain or Alternate card protects a game just like its player card.
 * The delete transaction checks again even when the editor showed Delete. */
const hasGamePost = (sql: Sql, id: string) =>
  sql
    .exec(
      "SELECT 1 FROM posts WHERE module = 'team' AND message_id IS NOT NULL AND (substr(id, 1, length(?1)) = ?1 OR substr(id, 1, length(?2)) = ?2) LIMIT 1",
      `game:${id}:`,
      `ca:${id}:`,
    )
    .toArray().length > 0;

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
  if (hasGamePost(sql, id))
    throw new InputError("Posted games can only be cancelled.");
  protectAnalysis(sql, game.team_id, id);
  stopUnposted(sql, id);
  sql.exec(
    "DELETE FROM notices WHERE substr(id, 1, length(?1)) = ?1 OR substr(id, 1, length(?2)) = ?2",
    `game:${id}:`,
    `lineup:${id}:`,
  );
  forgetCaptainNotices(sql, id);
  const people = penaltyPeople(sql, [id]);
  if (tableExists(sql, "sub_asks")) forgetGameAsks(sql, id);
  for (const table of GAME_DEPENDENTS)
    if (tableExists(sql, table))
      sql.exec(`DELETE FROM ${table} WHERE game_id = ?`, id);
  const now = Math.floor(Date.now() / 1000);
  // A game an upload made stays, archived: the file still names it, and the next upload must not bring it back.
  if (game.game_ref?.startsWith("upload:"))
    sql.exec(
      "UPDATE games SET archived_at = ?, updated_at = ? WHERE id = ?",
      now,
      now,
      id,
    );
  else {
    sql.exec("DELETE FROM game_changes WHERE game_id = ?", id);
    sql.exec("DELETE FROM games WHERE id = ?", id);
    noteGoneGame(sql, id, game.team_id);
  }
  withdrawGameOffers(sql, id, now);
  if (tableExists(sql, "suspensions"))
    recountTeamPeople(sql, game.team_id, now);
  if (people.length) evaluatePeople(sql, people, now);
}

/**
 * A team is deleted only when none of its games is still to be played; its
 * finished and cancelled games go with it, and another team's row that named it
 * as the opponent keeps the opponent's name (design: silent, so the history
 * follows the team). Runs in the caller's transaction.
 */
export function removeTeamGames(sql: Sql, teamId: string) {
  if (!tableExists(sql, "games")) return;
  protectAnalysis(sql, teamId);
  const open = sql
    .exec(
      "SELECT 1 FROM games WHERE team_id = ? AND status IN ('scheduled','postponed') AND archived_at IS NULL LIMIT 1",
      teamId,
    )
    .toArray();
  if (open.length)
    throw new InputError("Finish or cancel this team’s games first.");
  const ids = sql
    .exec<{ id: string }>("SELECT id FROM games WHERE team_id = ?", teamId)
    .toArray()
    .map((row) => row.id);
  const people = penaltyPeople(sql, ids);
  for (const id of ids) {
    stopUnposted(sql, id);
    sql.exec(
      "DELETE FROM notices WHERE substr(id, 1, length(?1)) = ?1 OR substr(id, 1, length(?2)) = ?2",
      `game:${id}:`,
      `lineup:${id}:`,
    );
    forgetCaptainNotices(sql, id);
    if (tableExists(sql, "sub_asks")) forgetGameAsks(sql, id);
    for (const table of GAME_DEPENDENTS)
      if (tableExists(sql, table))
        sql.exec(`DELETE FROM ${table} WHERE game_id = ?`, id);
    sql.exec("DELETE FROM game_changes WHERE game_id = ?", id);
  }
  if (tableExists(sql, "hone_film_sides"))
    sql.exec("DELETE FROM hone_film_sides WHERE team_id = ?", teamId);
  sql.exec(
    "UPDATE games SET opponent_team_id = NULL WHERE opponent_team_id = ?",
    teamId,
  );
  sql.exec("DELETE FROM games WHERE team_id = ?", teamId);
  const now = Math.floor(Date.now() / 1000);
  for (const id of ids) withdrawGameOffers(sql, id, now);
  if (tableExists(sql, "suspensions")) recountTeamPeople(sql, teamId, now);
  if (people.length) evaluatePeople(sql, people, now);
  sql.exec("DELETE FROM team_game_settings WHERE team_id = ?", teamId);
  forgetTeam(sql, teamId);
  forgetTeamReceipts(sql, teamId);
  forgetWhoComes(sql, teamId);
  if (tableExists(sql, "team_events")) forgetTeamEvents(sql, teamId);
  if (tableExists(sql, "team_questions")) forgetTeamQuestions(sql, teamId);
  forgetTeamHandovers(sql, teamId);
  // A team made again under this id starts from the default duties, with nobody opted in.
  for (const table of [
    "team_duties",
    "team_duty_own",
    "duty_optins",
    "team_subs",
    "team_sub_lists",
  ])
    if (tableExists(sql, table))
      sql.exec(`DELETE FROM ${table} WHERE team_id = ?`, teamId);
}

/** The teams a caller reads games of: every team for a manager, else those they are Captain or Alternate of. */
export function readableTeams(sql: Sql, who: Who): string[] {
  const ids = sql
    .exec<{ id: string }>("SELECT id FROM teams ORDER BY name")
    .toArray()
    .map((row) => row.id);
  return who.access.manager ? ids : ids.filter((id) => mayWrite(who, id));
}

const GAME_LIMIT = 300;
const CALENDAR_PAGE = 50;

export type GameFilter = {
  team?: string;
  /** The season reference; empty for manual games only. */
  season?: string;
  when?: "upcoming" | "past";
  /** Front Office uses season keys and includes manual games with every season. */
  calendar?: { page: number; q: string; goalie?: boolean };
};

const withSettings = (sql: Sql, game: GameRow) => ({
  ...game,
  edited: JSON.parse(game.edited) as string[],
  settings: gameSettings(sql, game.team_id),
});

function gameScope(teams: string[], who: Who, team?: string) {
  if ((team && !teams.includes(team)) || (!teams.length && !who.access.manager))
    throw new InputError(
      "Only a Captain, an Alternate or a manager can see games.",
    );
  return team ? [team] : teams;
}

const gameRow = (game: GameRow) => ({
  ...game,
  edited: JSON.parse(game.edited) as string[],
});

/** `/api/team/games` (design 15.6). Archived games stay out of the default view. */
export function listGames(sql: Sql, who: Who, now: number, filter: GameFilter) {
  const scope = gameScope(readableTeams(sql, who), who, filter.team);
  const where = [`team_id IN (${scope.map(() => "?").join(",")})`];
  const values: (string | number)[] = [...scope];
  if (filter.season !== undefined) {
    where.push(filter.season ? "season_ref = ?" : "season_ref IS NULL");
    if (filter.season) values.push(filter.season);
  }
  if (filter.when !== "past") where.push("archived_at IS NULL");
  else where.push("NOT (archived_at IS NOT NULL AND game_ref LIKE 'upload:%')");
  if (filter.when) {
    where.push(filter.when === "past" ? "ends_at < ?" : "ends_at >= ?");
    values.push(now);
  }
  return sql
    .exec<GameRow>(
      `SELECT * FROM games WHERE ${where.join(" AND ")} ORDER BY starts_at ${filter.when === "past" ? "DESC" : "ASC"}, id LIMIT ${GAME_LIMIT}`,
      ...values,
    )
    .toArray()
    .map(gameRow);
}

type TimeSettings = {
  timeZone: string;
  team: { quietStart: string; quietEnd: string };
};

export type GamePost = {
  key: string;
  label: string;
  /** When it goes out, or is due; null for one that follows the game. */
  at: number | null;
  state: "planned" | "posted" | "failed" | "retrying";
  channelId: string | null;
  messageId: string | null;
  error: string | null;
};

/**
 * What the game's posts are: the ones stored for it with their state, then the
 * ones its message settings will plan, timed as the planner times them (design 8.4).
 */
export function gamePosts(
  sql: Sql,
  game: GameRow,
  time: TimeSettings,
): GamePost[] {
  const settings = gameSettings(sql, game.team_id);
  const stored = sql
    .exec<{
      id: string;
      channel_id: string;
      message_id: string | null;
      publish_at: number;
      attempts: number;
      last_error: string | null;
      active: number;
    }>(
      "SELECT id, channel_id, message_id, publish_at, attempts, last_error, active FROM posts WHERE module = 'team' AND substr(id, 1, length(?1)) = ?1",
      `game:${game.id}:`,
    )
    .toArray();
  const out: GamePost[] = [];
  const known = new Set<string>();
  for (const row of stored) {
    const key = row.id.slice(`game:${game.id}:`.length);
    // The stored player card is the planned Who's in post, not a second one.
    known.add(key === "card" ? "whos-in" : key);
    const posted = row.message_id !== null;
    if (!posted && !row.active && !row.last_error) continue;
    out.push({
      key,
      label: key === "game-day" ? "Game day" : "Who’s in",
      at: Math.floor(row.publish_at / 1000),
      state: posted
        ? "posted"
        : (postDelivery({
            error: row.last_error,
            active: row.active,
            attempts: row.attempts,
          }) ?? "planned"),
      channelId: row.channel_id,
      messageId: row.message_id,
      error: row.last_error,
    });
  }
  const live = game.status === "scheduled" || game.status === "postponed";
  if (live && game.kind !== "practice") {
    const adjust = (instant: number, latest?: number) =>
      quietAdjust(
        instant,
        latest,
        time.timeZone,
        time.team.quietStart,
        time.team.quietEnd,
      );
    const planned = (key: string, label: string, at: number | null) => {
      if (!known.has(key))
        out.push({
          key,
          label,
          at,
          state: "planned",
          channelId: null,
          messageId: null,
          error: null,
        });
    };
    planned("whos-in", "Who’s in", cardOpensAt(sql, game, time));
    if (settings.gameday !== "off") {
      planned(
        "game-day",
        "Game day",
        adjust(game.starts_at - NIGHT_LEAD, game.starts_at - 3600),
      );
    }
  }
  return out.sort(
    (a, b) =>
      (a.at ?? Number.MAX_SAFE_INTEGER) - (b.at ?? Number.MAX_SAFE_INTEGER),
  );
}

/** `/api/team/game` (design 15.6): the game, its change history, posts and the team's settings. */
export function readGame(
  sql: Sql,
  who: Who,
  id: string,
  time?: TimeSettings,
  roles: RankRoles = { captainRoleId: "", alternateRoleId: "" },
) {
  const game = find(sql, id);
  if (!mayWrite(who, game.team_id))
    throw new InputError(
      "Only a Captain, an Alternate or a manager can see games.",
    );
  const team = sql
    .exec<{ id: string; name: string; logo_emoji_id: string | null }>(
      "SELECT id, name, logo_emoji_id FROM teams WHERE id = ?",
      game.team_id,
    )
    .toArray()[0];
  const opponent = game.opponent_team_id
    ? (sql
        .exec<{ id: string; name: string; logo_emoji_id: string | null }>(
          "SELECT id, name, logo_emoji_id FROM teams WHERE id = ?",
          game.opponent_team_id,
        )
        .toArray()[0] ?? null)
    : null;
  const season = game.season_ref
    ? sql
        .exec<SeasonRow>(
          "SELECT * FROM league_seasons WHERE provider = ? AND league_ref = ? AND season_ref = ?",
          game.provider,
          game.league_ref,
          game.season_ref,
        )
        .toArray()[0]
    : null;
  const colour = (teamId: string | null) =>
    teamId
      ? (sql
          .exec<{ label_color: string }>(
            "SELECT label_color FROM teams WHERE id = ?",
            teamId,
          )
          .toArray()[0]?.label_color ?? null)
      : null;
  const now = Math.floor(Date.now() / 1000);
  const deleted = season?.removed_at != null;
  const posts = time ? gamePosts(sql, game, time) : [];
  const visiblePosts =
    season &&
    (deleted ||
      (season.restored_at != null && game.ends_at <= season.restored_at))
      ? posts.filter((post) => post.state === "posted")
      : posts;
  const canSend =
    visiblePosts.some((post) => post.state === "failed") &&
    gameSeasonStarted(sql, id);
  return {
    ...withSettings(sql, game),
    now,
    team: team ?? null,
    opponentTeam: opponent,
    season: season
      ? seasonName(season)
      : game.season_ref
        ? `Season ${game.season_ref}`
        : null,
    seasonDeleted: deleted,
    /** The team's players with their answers for this game. */
    roster: gameRoster(sql, roles, id, game.team_id),
    counts: gameCounts(sql, id, game.team_id),
    /** Who a change made now would tell. */
    /** A move takes the game to a time still to come; a cancellation leaves its start. */
    told: toldBy(sql, id, now, {
      startsAt: Math.max(game.starts_at, now) + 1,
    }),
    toldCancel: toldBy(sql, id, now, { status: "cancelled" }),
    /** The published lineup only; null while none is out. */
    lineup: publishedLineup(sql, id),
    /** Crest colours where the server stores them; the opponent's only when it is one of our teams. */
    colours: {
      team: colour(game.team_id),
      opponent: colour(game.opponent_team_id),
    },
    posts: visiblePosts.map((post) => ({
      ...post,
      retryable: post.state === "failed" && canSend && postRetryable(game, now),
    })),
    /** The Result panel: the MVP and our goals from the sheet. */
    resultInfo: resultSummary(sql, id),
    /** Enter result is offered only where it would be accepted. */
    mayEnterResult: mayEnterResult(
      sql,
      {
        discordId: who.actorId,
        rank: who.rank,
        manager: who.access.manager,
      },
      now,
      id,
    ),
    /** Check again re-reads the league's sheet of a finished game. */
    checkable:
      who.access.manager &&
      !deleted &&
      game.status === "final" &&
      !!game.provider &&
      !!game.game_ref &&
      !game.game_ref.startsWith("upload:"),
    /** Check again was pressed today: it asks for nothing more until tomorrow. */
    checkedToday: checkedToday(sql, id),
    /** A manual game with nothing posted can be deleted. */
    deletable: game.source === "manual" && !hasGamePost(sql, id),
    changes: sql
      .exec(
        "SELECT at, source, field, before, after, actor_id FROM game_changes WHERE game_id = ? ORDER BY id",
        id,
      )
      .toArray(),
  };
}

/** The games whose Discord post failed: tried at least once and not yet posted. The Games page and the Overview both read it, so they agree. */
export function failedGamePosts(sql: Sql): { id: string }[] {
  return sql
    .exec<{ id: string }>(
      "SELECT DISTINCT substr(id, 6, 36) AS id FROM posts WHERE module = 'team' AND id LIKE 'game:%' AND message_id IS NULL AND active = 1 AND attempts > 0",
    )
    .toArray();
}

type GameSeason = Pick<GameRow, "provider" | "league_ref" | "season_ref">;

const keyOf = (game: GameSeason) =>
  game.season_ref && `${game.provider}:${game.league_ref}:${game.season_ref}`;

function gameSeasons(seasons: SeasonRow[], rows: GameSeason[]) {
  const used = new Set(rows.map(keyOf));
  const shown = seasons.filter((season) => used.has(seasonKey(season)));
  const active = shown.find((season) => season.started_at) ?? shown[0];
  return { shown, active };
}

/** Small calendars keep instant local filtering. For bigger clubs we only hydrate
 * the visible page. Count both ranges from the same scoped cursor and use the
 * browser's Unicode substring match, including literal SQL wildcard characters. */
function calendarGames(
  sql: Sql,
  who: Who,
  teamIds: string[],
  now: number,
  filter: GameFilter,
  seasons: SeasonRow[],
) {
  const { calendar } = filter;
  if (!calendar) return null;
  const scope = gameScope(teamIds, who, filter.team);
  const refs = sql
    .exec<GameSeason & { games: number }>(
      `SELECT provider,league_ref,season_ref,COUNT(*) AS games FROM games
       WHERE archived_at IS NULL AND team_id IN (${teamIds.map(() => "?").join(",") || "NULL"})
       GROUP BY provider,league_ref,season_ref`,
      ...teamIds,
    )
    .toArray();
  if (refs.reduce((n, r) => n + r.games, 0) <= GAME_LIMIT) return null;
  const { shown, active } = gameSeasons(seasons, refs);
  const only = shown[0];
  const chooseSeason =
    shown.length > 1 ||
    Boolean(
      only &&
        refs.some((row) => row.season_ref && keyOf(row) !== seasonKey(only)),
    );
  const selected = chooseSeason
    ? filter.season === undefined
      ? active
      : shown.find((row) => seasonKey(row) === filter.season)
    : undefined;
  const past = filter.when === "past";
  const order = past ? "starts_at DESC, id DESC" : "starts_at, id";
  const requested =
    Number.isSafeInteger(calendar.page) && calendar.page > 0
      ? calendar.page
      : 1;
  const needle = calendar.q.trim().toLowerCase();
  const found = sql.exec<GameRow>(
    `SELECT * FROM games
       WHERE archived_at IS NULL AND team_id IN (${scope.map(() => "?").join(",")})
         ${selected ? "AND (season_ref IS NULL OR (provider = ? AND league_ref = ? AND season_ref = ?))" : ""}
       ORDER BY ${order}`,
    ...scope,
    ...(selected
      ? [selected.provider, selected.league_ref, selected.season_ref]
      : []),
  );
  const rows = found.toArray();
  // Asked of every game still to be played, not only of the page shown.
  const seats = listSeats(
    sql,
    rows.filter((game) => game.status === "scheduled" && game.ends_at >= now),
  );
  let lacking = 0,
    upcoming = 0,
    ended = 0;
  let boundary: number | null = null;
  let last: string[] = [];
  let picked: string[] | undefined;
  for (const game of rows) {
    if (
      needle &&
      !game.opponent.toLowerCase().includes(needle) &&
      !game.rink.toLowerCase().includes(needle)
    )
      continue;
    const finished = game.ends_at < now;
    if (!finished && lacksGoalie(seats.get(game.id))) lacking++;
    else if (!finished && calendar.goalie && !past) continue;
    if (finished) ended++;
    else {
      upcoming++;
      boundary = Math.min(boundary ?? Infinity, game.ends_at + 1);
    }
    if (finished !== past) continue;
    const index = (past ? ended : upcoming) - 1;
    if (index % CALENDAR_PAGE === 0) {
      last = [];
      if (index / CALENDAR_PAGE + 1 === requested) picked = last;
    }
    last.push(game.id);
  }
  // Deletions between requests can remove the requested page. Return the last real one.
  const ids = picked ?? last;
  const games = ids.length
    ? sql
        .exec<GameRow>(
          `SELECT * FROM games WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY ${order}`,
          ...ids,
        )
        .toArray()
        .map(gameRow)
    : [];
  const pages = Math.max(
    1,
    Math.ceil((past ? ended : upcoming) / CALENDAR_PAGE),
  );
  return {
    games,
    shown,
    active,
    page: {
      number: Math.min(requested, pages),
      pages,
      upcoming,
      past: ended,
      lacking: past ? 0 : lacking,
      boundary,
      chooseSeason,
    },
  };
}

/** `/api/team/games` for the Games page: the games with what the list shows beside each, the teams the caller reads and the seasons. */
export function gamesView(
  core: Core,
  who: Who,
  now: number,
  filter: GameFilter,
) {
  const { sql } = core.storage;
  const teamIds = readableTeams(sql, who);
  const seasons = sql
    .exec<SeasonRow>(
      "SELECT * FROM league_seasons WHERE state != 'archived' AND removed_at IS NULL ORDER BY COALESCE(started_at, first_game_at, discovered_at) DESC",
    )
    .toArray();
  const calendar = calendarGames(sql, who, teamIds, now, filter, seasons);
  const games =
    calendar?.games ?? listGames(sql, who, now, filter.calendar ? {} : filter);
  const { shown, active } = calendar ?? gameSeasons(seasons, games);
  const teams = sql
    .exec<{
      id: string;
      name: string;
      logo_emoji_id: string | null;
      label_color: string;
    }>(
      `SELECT id, name, logo_emoji_id, label_color FROM teams WHERE archived_at IS NULL AND id IN (${teamIds.map(() => "?").join(",") || "NULL"}) ORDER BY name`,
      ...teamIds,
    )
    .toArray();
  const posts = new Set(
    teams.flatMap(({ id }) => (teamPostChannel(core, id) ? [id] : [])),
  );
  const problems = new Map<string, "failed" | "held" | "channel">();
  const ids = games.map((game) => game.id);
  const mark = (rows: { id: string }[], problem: "failed" | "held") => {
    for (const row of rows) problems.set(row.id, problem);
  };
  if (ids.length) {
    mark(failedGamePosts(sql), "failed");
    mark(
      sql
        .exec<{ id: string }>(
          "SELECT DISTINCT game_id AS id FROM league_review WHERE decision IS NULL AND game_id IS NOT NULL",
        )
        .toArray(),
      "held",
    );
  }
  // Only a game still to be played says who is coming.
  const ahead = games.filter(
    (game) => game.status === "scheduled" && game.ends_at >= now,
  );
  const seats = listSeats(sql, ahead);
  const most = new Map(
    [...new Set(ahead.map((game) => game.team_id))].map((id) => [
      id,
      maximums(sql, id).skaters,
    ]),
  );
  const seatsOf = (game: { id: string; team_id: string }) => {
    const held = seats.get(game.id);
    return held ? { ...held, most: most.get(game.team_id) ?? null } : null;
  };
  // The other club's logo: a club of the server's own, else the league's. Only clubs outside the list are read.
  const marks = new Map(teams.map((team) => [team.id, teamMark(team)]));
  for (const [id, mark] of teamMarks(
    sql,
    games
      .map((game) => game.opponent_team_id)
      .filter((id) => id && !marks.has(id)),
  ))
    marks.set(id, mark);
  const leagueLogo = opponentLogoPaths(core, games);
  return {
    manager: who.access.manager,
    now,
    ...(calendar && { page: calendar.page }),
    teams,
    seasons: shown.map((season) => ({
      ref: seasonKey(season),
      name: seasonName(season),
    })),
    season: active ? seasonKey(active) : null,
    games: games.map((game) => {
      const live = game.status === "scheduled" || game.status === "postponed";
      return {
        ...game,
        opponentLogo: opponentMark(
          { opponent_team_id: game.opponent_team_id, kind: game.kind },
          marks,
          () => leagueLogo(game),
        ).opponentLogo,
        seats: seatsOf(game),
        seasonKey: keyOf(game),
        problem:
          problems.get(game.id) ??
          (live && game.ends_at >= now && !posts.has(game.team_id)
            ? "channel"
            : null),
      };
    }),
  };
}

/** Active teams on the Overview. Managers see the same teams as the game list, including teams they do not play for. */
export function overview(sql: Sql, who: Who, now: number) {
  const teams = sql
    .exec<MarkRow>(
      "SELECT id, name, logo_emoji_id, label_color FROM teams WHERE archived_at IS NULL ORDER BY name",
    )
    .toArray();
  return {
    manager: who.access.manager,
    teams: teams.flatMap((team) => {
      const rank = who.rank(team.id);
      if (!rank && !who.access.manager) return [];
      const next =
        sql
          .exec(
            "SELECT id, starts_at, opponent, rink, kind, status FROM games WHERE team_id = ? AND archived_at IS NULL AND status IN ('scheduled','postponed') AND ends_at >= ? ORDER BY starts_at LIMIT 1",
            team.id,
            now,
          )
          .toArray()[0] ?? null;
      return [{ ...teamMark(team), rank, next }];
    }),
  };
}
