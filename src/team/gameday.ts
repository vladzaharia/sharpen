import { Temporal } from "@js-temporal/polyfill";
import { CA_ONLY } from "../copy";
import { InputError } from "../errors";
import { teamMembership } from "./league/matching";
import type { Rank } from "./ranks";
import { readRoster, slotKind } from "./roster";

type Sql = Pick<SqlStorage, "exec">;

/** Game Day ops (design 10.6). The format is fixed from T22 on: later packages add actions, never rename one. */
export const GAMEDAY_ACTIONS = [
  "attendance-mark",
  "attendance-confirm",
  "attendance-all-showed",
  "mvp-set",
] as const;
export type GamedayAction = (typeof GAMEDAY_ACTIONS)[number];
export const ATTENDANCE = ["here", "late", "no_show", "excused"] as const;
export type Attendance = (typeof ATTENDANCE)[number];
/** A game with no post-game work left is no longer current 18 hours after its start (10.5). */
const CURRENT_SECONDS = 18 * 3600;
/** Ledger rows older than this are pruned by the team tick; the device drops its ops after 48 h. */
export const OP_AGE_MS = 7 * 86400_000;
const OP_ID = /^[a-f\d-]{36}$/i;
const CA_REFUSAL = `${CA_ONLY}.`;

/** The verified caller, its rank read live when the op is applied. */
export type GamedayCaller = {
  discordId: string;
  rank: (teamId: string) => Rank | null;
};

type Game = {
  id: string;
  team_id: string;
  status: string;
  starts_at: number;
  archived_at: number | null;
  roll_call_confirmed_by: string | null;
  roll_call_confirmed_at: number | null;
  gameday_revision: number;
};

type AttendanceRow = {
  game_id: string;
  person_id: string;
  status: Attendance | null;
  source: "roll-call" | "confirm" | "game-sheet";
  recorded_by: string;
  recorded_at: number;
  device_at: number | null;
  sheet_played: number | null;
  disagreement: string | null;
  version: number;
};

type AwardRow = {
  person_id: string | null;
  set_by: string;
  set_at: number;
  version: number;
};

const isCa = (rank: Rank | null) => rank === "captain" || rank === "alternate";

/** The stored value an op saw changed: kept, with who changed it and when (10.6). */
export type Conflict = { current: object; by: string | null; at: number };
export type OpResult =
  | { saved: true; changed: boolean; current: object | null; revision: number }
  | { conflict: Conflict; revision: number };

/** A Discord id's display name; `league` for a mark from the game sheet. */
function nameOf(sql: Sql, discordId: string | null): string | null {
  if (!discordId) return null;
  if (discordId === "league") return "League";
  return (
    sql
      .exec<{ name: string }>(
        "SELECT people.name FROM profiles JOIN people ON people.id = profiles.person_id WHERE profiles.discord_id = ?",
        discordId,
      )
      .toArray()[0]?.name || null
  );
}

const findGame = (sql: Sql, id: string) =>
  sql.exec<Game>("SELECT * FROM games WHERE id = ?", id).toArray()[0];

const revisionOf = (sql: Sql, gameId: string) =>
  sql
    .exec<{ gameday_revision: number }>(
      "SELECT gameday_revision FROM games WHERE id = ?",
      gameId,
    )
    .one().gameday_revision;

/** The game an op is for, refused unless the caller is Captain or Alternate of its team right now and the game is on. */
function opGame(sql: Sql, caller: GamedayCaller, gameId: unknown): Game {
  const game = typeof gameId === "string" ? findGame(sql, gameId) : undefined;
  if (!game) throw new InputError("Game not found.", "gameId");
  // Never a tier: administrators and managers have no path to roll call or MVP (design 4.3).
  if (!isCa(caller.rank(game.team_id))) throw new InputError(CA_REFUSAL);
  if (game.status === "cancelled") throw new InputError("Game cancelled.");
  if (game.status === "postponed") throw new InputError("Game postponed.");
  if (game.archived_at) throw new InputError("Game not found.", "gameId");
  return game;
}

/** Everyone a game's roll call and MVP may name: the team, and anyone the game already lists (subs and guests). */
function gamePeople(sql: Sql, game: Pick<Game, "id" | "team_id">): string[] {
  const ids = new Set(
    teamMembership(sql, game.team_id).map((member) => member.personId),
  );
  for (const row of sql
    .exec<{ person_id: string }>(
      `SELECT person_id FROM availability WHERE game_id = ?1
       UNION SELECT person_id FROM roster_slots WHERE game_id = ?1 AND person_id IS NOT NULL
       UNION SELECT person_id FROM attendance WHERE game_id = ?1`,
      game.id,
    )
    .toArray())
    ids.add(row.person_id);
  return [...ids];
}

function inGame(sql: Sql, game: Game, personId: unknown): string {
  if (typeof personId !== "string" || !gamePeople(sql, game).includes(personId))
    throw new InputError("That player is not on this team.", "personId");
  return personId;
}

/** `expectedVersion`: the row version the device saw, null for no row yet. */
function expected(payload: Record<string, unknown>): number | null {
  const value = payload.expectedVersion;
  if (value === null) return null;
  if (typeof value === "number" && Number.isInteger(value) && value >= 0)
    return value;
  throw new InputError("This request is out of date.", "expectedVersion");
}

const attendanceOf = (sql: Sql, gameId: string, personId: string) =>
  sql
    .exec<AttendanceRow>(
      "SELECT * FROM attendance WHERE game_id = ? AND person_id = ?",
      gameId,
      personId,
    )
    .toArray()[0] ?? null;

const attendanceView = (sql: Sql, row: AttendanceRow) => ({
  personId: row.person_id,
  status: row.status,
  source: row.source,
  by: nameOf(sql, row.recorded_by),
  at: row.recorded_at,
  deviceAt: row.device_at,
  sheetPlayed: row.sheet_played,
  disagreement: row.disagreement,
  version: row.version,
});

const awardOf = (sql: Sql, gameId: string) =>
  sql
    .exec<AwardRow>(
      "SELECT person_id, set_by, set_at, version FROM game_awards WHERE game_id = ? AND award = 'mvp'",
      gameId,
    )
    .toArray()[0] ?? null;

const awardView = (sql: Sql, row: AwardRow) => ({
  personId: row.person_id,
  by: nameOf(sql, row.set_by),
  at: row.set_at,
  version: row.version,
});

/** Writes one attendance mark (a clear keeps the row and moves its version). Returns whether anything changed. */
function writeMark(
  sql: Sql,
  game: Game,
  personId: string,
  status: Attendance | null,
  source: AttendanceRow["source"],
  by: string,
  now: number,
  deviceAt: number | null,
) {
  const before = attendanceOf(sql, game.id, personId);
  if ((before?.status ?? null) === status) return false;
  sql.exec(
    `INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at, device_at, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT (game_id, person_id) DO UPDATE SET
       status = excluded.status, source = excluded.source, recorded_by = excluded.recorded_by,
       recorded_at = excluded.recorded_at, device_at = excluded.device_at, version = attendance.version + 1`,
    game.id,
    personId,
    status,
    source,
    by,
    now,
    deviceAt,
  );
  // After Confirm Attendance a mark still applies, and is logged on the game.
  if (game.roll_call_confirmed_at !== null)
    sql.exec(
      "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES (?, ?, 'person', ?, ?, ?, ?)",
      game.id,
      now,
      `attendance:${personId}`,
      before?.status ?? null,
      status,
      by,
    );
  return true;
}

function markAttendance(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const game = opGame(sql, caller, payload.gameId);
  const personId = inGame(sql, game, payload.personId);
  const status = payload.status;
  if (status !== null && !ATTENDANCE.includes(status as Attendance))
    throw new InputError("Choose Here, Late, No-show or Excused.", "status");
  const version = expected(payload);
  const deviceAt =
    typeof payload.deviceAt === "number" && Number.isFinite(payload.deviceAt)
      ? Math.floor(payload.deviceAt)
      : null;
  const before = attendanceOf(sql, game.id, personId);
  const same = (before?.status ?? null) === status;
  if (!same && (before?.version ?? null) !== version && before)
    return {
      conflict: {
        current: attendanceView(sql, before),
        by: nameOf(sql, before.recorded_by),
        at: before.recorded_at,
      },
      revision: game.gameday_revision,
    };
  const changed =
    !same &&
    writeMark(
      sql,
      game,
      personId,
      status as Attendance | null,
      "roll-call",
      caller.discordId,
      now,
      deviceAt,
    );
  const after = attendanceOf(sql, game.id, personId);
  return {
    saved: true,
    changed,
    current: after ? attendanceView(sql, after) : null,
    revision: revisionOf(sql, game.id),
  };
}

/** Sets `roll_call_confirmed_*` once; a later confirm changes nothing. */
function confirm(sql: Sql, game: Game, by: string, now: number) {
  if (game.roll_call_confirmed_at !== null) return false;
  sql.exec(
    "UPDATE games SET roll_call_confirmed_by = ?, roll_call_confirmed_at = ? WHERE id = ? AND roll_call_confirmed_at IS NULL",
    by,
    now,
    game.id,
  );
  return true;
}

const confirmedView = (sql: Sql, gameId: string) => {
  const game = findGame(sql, gameId) as Game;
  return {
    by: nameOf(sql, game.roll_call_confirmed_by),
    at: game.roll_call_confirmed_at,
  };
};

/** The lineup All Showed marks: the roster without Not playing, or the In answers while no roster exists. */
function lineupPeople(sql: Sql, gameId: string): string[] {
  const roster = readRoster(sql, gameId);
  if (roster)
    return roster.slots.flatMap((s) =>
      s.personId && slotKind(s.slot) !== "scratch" ? [s.personId] : [],
    );
  return sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM availability WHERE game_id = ? AND status = 'in' AND reconfirm = 0 ORDER BY first_set_at, person_id",
      gameId,
    )
    .toArray()
    .map((row) => row.person_id);
}

function allShowed(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const game = opGame(sql, caller, payload.gameId);
  const noShow = payload.noShow ?? [];
  if (
    !Array.isArray(noShow) ||
    noShow.some((id) => typeof id !== "string") ||
    noShow.length > 100
  )
    throw new InputError("This request is out of date.", "noShow");
  const lineup = lineupPeople(sql, game.id);
  if (noShow.some((id) => !lineup.includes(id)))
    throw new InputError("That player is not in the lineup.", "noShow");
  let marked = 0;
  for (const personId of lineup) {
    // Only rows with no mark: a mark someone set is never overwritten.
    if (attendanceOf(sql, game.id, personId)?.status) continue;
    if (
      writeMark(
        sql,
        game,
        personId,
        noShow.includes(personId) ? "no_show" : "here",
        "confirm",
        caller.discordId,
        now,
        null,
      )
    )
      marked += 1;
  }
  const confirmed = confirm(sql, game, caller.discordId, now);
  return {
    saved: true,
    changed: marked > 0 || confirmed,
    current: { marked, confirmed: confirmedView(sql, game.id) },
    revision: revisionOf(sql, game.id),
  };
}

function setMvp(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const game = opGame(sql, caller, payload.gameId);
  const personId =
    payload.personId === null ? null : inGame(sql, game, payload.personId);
  const version = expected(payload);
  const before = awardOf(sql, game.id);
  const same = (before?.person_id ?? null) === personId;
  if (!same && before && before.version !== version)
    return {
      conflict: {
        current: awardView(sql, before),
        by: nameOf(sql, before.set_by),
        at: before.set_at,
      },
      revision: game.gameday_revision,
    };
  if (!same)
    sql.exec(
      `INSERT INTO game_awards (game_id, award, person_id, set_by, set_at, version) VALUES (?, 'mvp', ?, ?, ?, 0)
       ON CONFLICT (game_id, award) DO UPDATE SET
         person_id = excluded.person_id, set_by = excluded.set_by, set_at = excluded.set_at, version = game_awards.version + 1`,
      game.id,
      personId,
      caller.discordId,
      now,
    );
  const after = awardOf(sql, game.id);
  return {
    saved: true,
    changed: !same,
    current: after ? awardView(sql, after) : null,
    revision: revisionOf(sql, game.id),
  };
}

/** The ledger key of an op: per caller, so one person's opId never answers another's. */
export function gamedayOpKey(
  discordId: string,
  payload: Record<string, unknown>,
) {
  if (typeof payload.opId !== "string" || !OP_ID.test(payload.opId))
    throw new InputError("This request is out of date.", "opId");
  return `gameday:${discordId}:${payload.opId}`;
}

/**
 * Applies one op inside the caller's `runMutation` transaction. Rank is read
 * here, when the op is applied, not when the device queued it. A stale version
 * whose value differs returns a conflict as a value; a stale version whose
 * value is already stored succeeds as a no-op.
 */
export function applyGamedayOp(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  payload: Record<string, unknown>,
): OpResult {
  const action = payload.action;
  if (action === "attendance-mark")
    return markAttendance(sql, caller, now, payload);
  if (action === "attendance-all-showed")
    return allShowed(sql, caller, now, payload);
  if (action === "mvp-set") return setMvp(sql, caller, now, payload);
  if (action === "attendance-confirm") {
    const game = opGame(sql, caller, payload.gameId);
    const changed = confirm(sql, game, caller.discordId, now);
    return {
      saved: true,
      changed,
      current: confirmedView(sql, game.id),
      revision: revisionOf(sql, game.id),
    };
  }
  throw new InputError("Unknown action.", "action");
}

/** The ledger rows older than 7 days go (the team tick). */
export function pruneGamedayOps(sql: Sql, nowMs: number) {
  sql.exec("DELETE FROM gameday_ops WHERE created_at < ?", nowMs - OP_AGE_MS);
}

/** When the oldest ledger row is due for pruning; reads storage only. */
export function gamedayWake(sql: Sql): number[] {
  const oldest = sql
    .exec<{ at: number | null }>(
      "SELECT MIN(created_at) AS at FROM gameday_ops",
    )
    .one().at;
  return oldest === null ? [] : [oldest + OP_AGE_MS];
}

/** The teams the caller is Captain or Alternate of, right now. */
export function caTeams(sql: Sql, caller: GamedayCaller): string[] {
  return sql
    .exec<{ id: string }>("SELECT id FROM teams ORDER BY name, id")
    .toArray()
    .map((row) => row.id)
    .filter((id) => isCa(caller.rank(id)));
}

/** The full Game Day state of one game, with the revision the poll compares. */
export function gamedaySnapshot(sql: Sql, gameId: string, zone: string) {
  const game = sql
    .exec<Record<string, SqlStorageValue> & Game>(
      "SELECT * FROM games WHERE id = ?",
      gameId,
    )
    .one();
  const team = sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE id = ?",
      game.team_id,
    )
    .toArray()[0];
  const ids = gamePeople(sql, game);
  const people = ids
    .map(
      (id) =>
        sql
          .exec<{
            id: string;
            name: string;
            number: string;
            discord_id: string | null;
          }>(
            "SELECT people.id, people.name, people.number, profiles.discord_id FROM people LEFT JOIN profiles ON profiles.person_id = people.id WHERE people.id = ?",
            id,
          )
          .toArray()[0],
    )
    .filter((row) => row !== undefined)
    .map((row) => ({
      id: row.id,
      name: row.name,
      number: row.number,
      discordId: row.discord_id,
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const roster = readRoster(sql, gameId);
  const award = awardOf(sql, gameId);
  const start = Temporal.Instant.fromEpochMilliseconds(
    Number(game.starts_at) * 1000,
  ).toZonedDateTimeISO(zone);
  return {
    id: game.id,
    teamId: game.team_id,
    team: team ? { id: team.id, name: team.name } : null,
    opponent: game.opponent,
    opponentTeamId: game.opponent_team_id,
    kind: game.kind,
    status: game.status,
    startsAt: game.starts_at,
    endsAt: game.ends_at,
    /** The start's date in the server's time zone. */
    date: start.toPlainDate().toString(),
    rink: game.rink,
    note: game.note,
    lockerRoom: game.locker_room,
    jersey: game.jersey,
    result:
      game.goals_for === null && game.result === null
        ? null
        : {
            goalsFor: game.goals_for,
            goalsAgainst: game.goals_against,
            decidedIn: game.decided_in,
            result: game.result,
            source: game.result_source,
          },
    rollCall: {
      by: nameOf(sql, game.roll_call_confirmed_by),
      at: game.roll_call_confirmed_at,
    },
    people,
    roster: roster && {
      state: roster.state,
      revision: roster.revision,
      slots: roster.slots.map((s) => ({
        slot: s.slot,
        personId: s.personId,
        position: s.position,
        line: s.line,
        locked: s.locked,
      })),
    },
    answers: sql
      .exec<{
        person_id: string;
        status: string;
        timing: string;
        note: string;
        running_late_at: number | null;
        set_by: string;
        set_at: number;
        version: number;
      }>(
        "SELECT a.*, p.name AS by_name FROM availability a LEFT JOIN people p ON p.id = a.set_by WHERE a.game_id = ? AND a.reconfirm = 0 ORDER BY a.first_set_at, a.person_id",
        gameId,
      )
      .toArray()
      .map((row) => ({
        personId: row.person_id,
        status: row.status,
        timing: row.timing,
        note: row.note,
        runningLateAt: row.running_late_at,
        by: (row as { by_name?: string | null }).by_name || null,
        at: row.set_at,
        version: row.version,
      })),
    attendance: sql
      .exec<AttendanceRow>(
        "SELECT * FROM attendance WHERE game_id = ? ORDER BY person_id",
        gameId,
      )
      .toArray()
      .map((row) => attendanceView(sql, row)),
    mvp: award && awardView(sql, award),
    alerts: sql
      .exec<{
        id: string;
        kind: string;
        detail: string;
        claimed_by: string | null;
        claimed_at: number | null;
      }>(
        "SELECT id, kind, detail, claimed_by, claimed_at FROM ca_alerts WHERE game_id = ? AND resolved_at IS NULL ORDER BY created_at, id",
        gameId,
      )
      .toArray()
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        claimedBy: nameOf(sql, row.claimed_by),
        claimedAt: row.claimed_at,
      })),
    revision: game.gameday_revision,
  };
}
export type GamedaySnapshot = ReturnType<typeof gamedaySnapshot>;

/** `GET /api/gameday/game`: one game of a team the caller is Captain or Alternate of; unchanged when the device's revision is current. */
export function gamedayGame(
  sql: Sql,
  caller: GamedayCaller,
  gameId: string,
  since: number | null,
  zone: string,
): GamedaySnapshot | { unchanged: true; revision: number } | null {
  const game = findGame(sql, gameId);
  if (!game || game.archived_at) return null;
  if (!isCa(caller.rank(game.team_id))) throw new InputError(CA_REFUSAL);
  if (since !== null && since === game.gameday_revision)
    return { unchanged: true, revision: game.gameday_revision };
  return gamedaySnapshot(sql, gameId, zone);
}

/**
 * The current game of each team (design 10.5): one that started in the last
 * 18 hours with roll call unconfirmed or no MVP; otherwise the next game today
 * in the server's time zone; otherwise the next upcoming game.
 */
function currentGame(sql: Sql, teamId: string, now: number, zone: string) {
  const started = sql
    .exec<{ id: string }>(
      `SELECT g.id FROM games g WHERE g.team_id = ? AND g.archived_at IS NULL AND g.status NOT IN ('cancelled','postponed')
         AND g.starts_at <= ? AND g.starts_at > ?
         AND (g.roll_call_confirmed_at IS NULL OR NOT EXISTS (
           SELECT 1 FROM game_awards a WHERE a.game_id = g.id AND a.award = 'mvp' AND a.person_id IS NOT NULL))
       ORDER BY g.starts_at DESC LIMIT 1`,
      teamId,
      now,
      now - CURRENT_SECONDS,
    )
    .toArray()[0];
  if (started) return started.id;
  const upcoming = sql
    .exec<{ id: string; starts_at: number }>(
      `SELECT id, starts_at FROM games WHERE team_id = ? AND archived_at IS NULL AND status NOT IN ('cancelled','postponed')
         AND starts_at > ? ORDER BY starts_at, id`,
      teamId,
      now,
    )
    .toArray();
  const today = dayOf(now, zone);
  return (
    upcoming.find((g) => dayOf(g.starts_at, zone) === today)?.id ??
    upcoming[0]?.id ??
    null
  );
}

const dayOf = (seconds: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(seconds * 1000)
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .toString();

/** `GET /api/gameday/today`: the current games of the caller's C/A teams only; null when the caller is Captain or Alternate of none. */
export function gamedayToday(
  sql: Sql,
  caller: GamedayCaller,
  now: number,
  zone: string,
) {
  const teams = caTeams(sql, caller);
  if (!teams.length) return null;
  const games = teams
    .map((teamId) => currentGame(sql, teamId, now, zone))
    .filter((id) => id !== null)
    .map((id) => gamedaySnapshot(sql, id, zone))
    .sort((a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id));
  return { date: dayOf(now, zone), games };
}
