import { Temporal } from "@js-temporal/polyfill";
import { TEAMS_OFF } from "../../copy";
import type { Core } from "../../core/module";
import { moduleOn, modulesOf } from "../../core/module-registry";
import { InputError } from "../../errors";
import { numberOf, sameNumber } from "../../people/facts";
import { DEFAULT_TIMEZONE } from "../../zones";
import { teamMemberIds } from "../card";
import { type GameRow, onChanged, toldByMoves } from "../games";
import { OPPONENT_MAX, RINK_MAX } from "../limits";
import { type MovedMany, movedManyKey } from "../nudges";
import {
  type CsvRow,
  indexOf,
  livePool,
  match,
  type Pool,
} from "../positions-import";
import { gameSettings } from "../settings";
import { teamMembership } from "./matching";
import type {
  LeagueGameRecord,
  LeagueRosterRecord,
  SyncBatch,
} from "./provider";
import { normalizeName } from "./util";

const NEAR_SECONDS = 90 * 60;
const DEFAULT_MINUTES = 75;
/** `team_players.added_by` of a player an upload created: a later upload may change that player's number. */
export const UPLOAD_ORIGIN = "upload";
/** `games.game_ref` of a game an upload created; only the prefix means anything, and a league adopting the game replaces it. */
export const GAME_KEY = "upload:";
/** The number an upload last wrote for a person: a later upload changes the number only while it is still that one. */
const numberKey = (personId: string) => `upload-number:${personId}`;

/** A move the manager was shown: the game, and its time (epoch seconds) before and after. */
export type ConfirmedMove = { gameId: string; from: number; to: number };

export function confirmedMoves(value: unknown): ConfirmedMove[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter(
    (item): item is ConfirmedMove =>
      typeof item?.gameId === "string" &&
      Number.isFinite(item.from) &&
      Number.isFinite(item.to),
  );
}

export type TeamUploadResult = {
  inserted: string[];
  changed: string[];
  adopted: string[];
  held: string[];
  /** Ids of the people added. */
  people: string[];
  added: number;
  updated: number;
  /** Rows the file has that are already there. */
  already: number;
  /** Rows that could not be used; each is named in `warnings`. */
  skipped: number;
  /** The games or players the file adds, in words. */
  adds: string[];
  /** Moves of games people have answered, waiting for the manager to confirm. */
  moves: string[];
  /** The same moves, to send back with the confirmation: only these are applied. */
  pending: ConfirmedMove[];
  /** How many players those moves message. */
  told: number;
  warnings: string[];
  complete: boolean;
  summary: string;
};

export const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** What happened, in words: "2 games added, 1 game updated, 20 already there". */
export function uploadSummary(
  noun: string,
  added: number,
  updated: number,
  already: number,
  skipped: number,
) {
  const parts = [
    added ? `${plural(added, noun)} added` : "",
    updated ? `${plural(updated, noun)} updated` : "",
    already ? `${already} already there` : "",
    skipped ? `${plural(skipped, noun)} not added` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "Nothing new in that file";
}

/** A local date and time in the server's zone; a time that does not exist or happens twice is refused, never guessed. */
function instantOf(zone: string, date: string, time: string): number | null {
  try {
    return Math.floor(
      Temporal.PlainDateTime.from(`${date}T${time}`, {
        overflow: "reject",
      }).toZonedDateTime(zone, { disambiguation: "reject" }).epochMilliseconds /
        1000,
    );
  } catch {
    return null;
  }
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "Sun, Mar 10, 2:30 AM vs Night Ferns", from a local date and time. */
function label(date: string, time: string, opponent: string) {
  const at = Temporal.PlainDateTime.from(`${date}T${time}`);
  const clock = `${at.hour % 12 || 12}:${String(at.minute).padStart(2, "0")} ${at.hour < 12 ? "AM" : "PM"}`;
  const when = `${DAYS[at.dayOfWeek - 1]}, ${MONTHS[at.month - 1]} ${at.day}, ${clock}`;
  return opponent ? `${when} vs ${opponent}` : when;
}

const hasPersonEdit = (sql: SqlStorage, id: string) =>
  sql
    .exec(
      "SELECT 1 FROM game_changes WHERE game_id = ? AND source = 'person' LIMIT 1",
      id,
    )
    .toArray().length > 0;

const has = (sql: SqlStorage, table: string, id: string) =>
  sql.exec(`SELECT 1 FROM ${table} WHERE game_id = ? LIMIT 1`, id).toArray()
    .length > 0;

/**
 * Whether a file may move a game: "free" when nobody has answered, "ask" when people have (the manager confirms),
 * "locked" once there is a lineup, attendance or a result, or the game is over.
 */
function moveState(sql: SqlStorage, game: GameRow, now: number) {
  if (
    game.starts_at <= now ||
    game.result !== null ||
    game.goals_for !== null ||
    has(sql, "rosters", game.id) ||
    has(sql, "attendance", game.id)
  )
    return "locked";
  return has(sql, "availability", game.id) ? "ask" : "free";
}

type Totals = {
  added: number;
  updated: number;
  already: number;
  skipped: number;
};

type Row = {
  opponent: string;
  startsAt: number;
  localDate: string;
  localTime: string;
  key: string;
  kind: string;
  home: number;
  rink: string;
};

/** A game the upload moved, with the start it had. */
type Move = { id: string; was: number };

/**
 * One Moved message per person for the whole upload, naming every game of theirs it moved, earliest first. The
 * earliest game's notice carries it; the others are dropped, and the stored list is what the message is built from.
 * A sub keeps one message for each game: each is answered by the request that brought them.
 */
function oneMovedPerPerson(core: Core, teamId: string, moved: Move[]) {
  const sql = core.storage.sql;
  const team = new Set(teamMemberIds(sql, teamId));
  const onTeam = (discordId: string) =>
    sql
      .exec<{ person_id: string | null }>(
        "SELECT person_id FROM profiles WHERE discord_id = ?",
        discordId,
      )
      .toArray()
      .some((row) => row.person_id !== null && team.has(row.person_id));
  const people = new Map<string, { carrier: string; entries: MovedMany }>();
  const ordered = moved
    .map((move) => ({
      move,
      at:
        sql
          .exec<{ starts_at: number }>(
            "SELECT starts_at FROM games WHERE id = ?",
            move.id,
          )
          .toArray()[0]?.starts_at ?? 0,
    }))
    .sort((a, b) => a.at - b.at);
  for (const { move, at } of ordered)
    for (const notice of sql
      .exec<{ id: string; user_id: string }>(
        "SELECT id, user_id FROM notices WHERE substr(id, 1, length(?1)) = ?1",
        `game:${move.id}:moved:`,
      )
      .toArray()) {
      if (!onTeam(notice.user_id)) continue;
      const entry = {
        gameId: move.id,
        startsAt: at,
        was: move.was,
        // The id ends `moved:<start>:<r or s>:<person>`.
        dated: notice.id.split(":").at(-2) === "r",
      };
      const seen = people.get(notice.user_id);
      if (seen) {
        seen.entries.push(entry);
        sql.exec("DELETE FROM notices WHERE id = ?", notice.id);
      } else
        people.set(notice.user_id, { carrier: notice.id, entries: [entry] });
    }
  for (const { carrier, entries } of people.values())
    if (entries.length > 1) core.storage.kv.put(movedManyKey(carrier), entries);
}

function uploadGames(
  core: Core,
  teamId: string,
  teamName: string,
  zone: string,
  records: LeagueGameRecord[],
  now: number,
  confirmMoves: ConfirmedMove[] | undefined,
  out: TeamUploadResult,
  totals: Totals,
) {
  const sql = core.storage.sql;
  const ours = normalizeName(teamName);
  const rows: Row[] = [];
  let other = 0;
  for (const record of records) {
    const side =
      normalizeName(record.home.name) === ours
        ? "home"
        : normalizeName(record.away.name) === ours
          ? "away"
          : null;
    if (!side) {
      other++;
      continue;
    }
    // As long as a form takes, whatever the file holds.
    const opponent = (side === "home" ? record.away : record.home).name
      .trim()
      .slice(0, OPPONENT_MAX)
      .trim();
    const startsAt = instantOf(zone, record.localDate, record.localTime);
    if (startsAt === null) {
      out.warnings.push(
        `${label(record.localDate, record.localTime, opponent)}: That time doesn't exist or happens twice. Add it by hand.`,
      );
      totals.skipped++;
      continue;
    }
    rows.push({
      opponent,
      startsAt,
      localDate: record.localDate,
      localTime: record.localTime,
      key: `${GAME_KEY}${record.localDate}T${record.localTime}:${normalizeName(opponent).replace(/ /g, "-")}`,
      kind: record.practice ? "practice" : "game",
      home: side === "home" ? 1 : 0,
      rink: record.rink.trim().slice(0, RINK_MAX).trim(),
    });
  }
  if (!rows.length) {
    if (other) out.warnings.push(`No rows for ${teamName} in that file.`);
    return;
  }
  const first = Math.min(...rows.map((row) => row.startsAt));
  const last = Math.max(...rows.map((row) => row.startsAt));
  // A game an upload made and someone deleted stays, archived, so the next upload does not bring it back.
  const games = sql
    .exec<GameRow>(
      "SELECT * FROM games WHERE team_id = ? AND starts_at BETWEEN ? AND ? ORDER BY starts_at, id",
      teamId,
      first - NEAR_SECONDS,
      last + NEAR_SECONDS,
    )
    .toArray()
    .filter((game) => !game.archived_at || game.game_ref?.startsWith(GAME_KEY));
  // Best match first, one game for one row: exact time and opponent, the file's own key, the nearest game of
  // that opponent, and only then the nearest game with no opponent.
  const claimed = new Set<string>();
  const found: (GameRow | undefined)[] = [];
  const pass = (ok: (row: Row, game: GameRow) => boolean) => {
    const pairs: { at: number; game: GameRow; gap: number }[] = [];
    for (const [at, row] of rows.entries())
      if (!found[at])
        for (const game of games)
          if (!claimed.has(game.id) && ok(row, game))
            pairs.push({
              at,
              game,
              gap: Math.abs(game.starts_at - row.startsAt),
            });
    pairs.sort((a, b) => a.gap - b.gap || a.at - b.at);
    for (const pair of pairs)
      if (!found[pair.at] && !claimed.has(pair.game.id)) {
        found[pair.at] = pair.game;
        claimed.add(pair.game.id);
      }
  };
  const sameOpponent = (row: Row, game: GameRow) =>
    normalizeName(game.opponent) === normalizeName(row.opponent);
  const near = (row: Row, game: GameRow) =>
    Math.abs(game.starts_at - row.startsAt) <= NEAR_SECONDS;
  pass(
    (row, game) => game.starts_at === row.startsAt && sameOpponent(row, game),
  );
  pass((row, game) => game.game_ref === row.key);
  pass((row, game) => near(row, game) && sameOpponent(row, game));
  pass(
    (row, game) => near(row, game) && game.opponent === "" && !game.archived_at,
  );
  const moved: Move[] = [];
  for (const [at, row] of rows.entries()) {
    const game = found[at];
    if (!game) {
      const id = crypto.randomUUID();
      const minutes = gameSettings(sql, teamId).game_minutes ?? DEFAULT_MINUTES;
      sql.exec(
        `INSERT INTO games (id, team_id, game_ref, starts_at, ends_at, time_zone, local_date, local_time, rink, opponent,
           home, kind, source, time_by, rink_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', 'person', 'person', ?, ?)`,
        id,
        teamId,
        row.key,
        row.startsAt,
        row.startsAt + minutes * 60,
        zone,
        row.localDate,
        row.localTime,
        row.rink,
        row.opponent,
        row.home,
        row.kind,
        now,
        now,
      );
      out.inserted.push(id);
      out.adds.push(label(row.localDate, row.localTime, row.opponent));
      totals.added++;
      continue;
    }
    // A game a person added or edited, or one called off or deleted, is theirs; only an untouched uploaded game follows the file.
    const own =
      !game.archived_at &&
      game.game_ref?.startsWith(GAME_KEY) &&
      game.source === "manual" &&
      game.status === "scheduled" &&
      !hasPersonEdit(sql, game.id);
    if (!own) {
      totals.already++;
      continue;
    }
    const set: Record<string, string | number> = {};
    if (game.starts_at !== row.startsAt) {
      const state = moveState(sql, game, now);
      const shown = confirmMoves?.some(
        (move) =>
          move.gameId === game.id &&
          move.from === game.starts_at &&
          move.to === row.startsAt,
      );
      if (state === "ask" && !shown) {
        const was = label(game.local_date, game.local_time, game.opponent);
        if (confirmMoves) {
          out.warnings.push(
            `${was}: This changed since you checked. It was not moved.`,
          );
        } else {
          out.moves.push(
            `${was} moves to ${label(row.localDate, row.localTime, row.opponent)}`,
          );
          out.pending.push({
            gameId: game.id,
            from: game.starts_at,
            to: row.startsAt,
          });
        }
        continue;
      }
      if (state === "locked")
        out.warnings.push(
          `${label(game.local_date, game.local_time, game.opponent)}: The file has another time. This game keeps its time.`,
        );
      else {
        set.starts_at = row.startsAt;
        set.ends_at = row.startsAt + (game.ends_at - game.starts_at);
        set.local_date = row.localDate;
        set.local_time = row.localTime;
        set.previous_starts_at = game.starts_at;
        set.moved_at = now;
      }
    }
    if (game.rink !== row.rink) set.rink = row.rink;
    if (game.opponent !== row.opponent) set.opponent = row.opponent;
    if (game.home !== row.home) set.home = row.home;
    if (game.kind !== row.kind) set.kind = row.kind;
    const columns = Object.keys(set);
    if (!columns.length) {
      totals.already++;
      continue;
    }
    set.revision = game.revision + 1;
    set.updated_at = now;
    const names = Object.keys(set);
    sql.exec(
      `UPDATE games SET ${names.map((name) => `${name} = ?`).join(", ")} WHERE id = ?`,
      ...names.map((name) => set[name] as string | number),
      game.id,
    );
    for (const name of columns)
      sql.exec(
        "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES (?, ?, 'upload', ?, ?, ?, NULL)",
        game.id,
        now,
        name,
        String((game as unknown as Record<string, unknown>)[name] ?? ""),
        String(set[name]),
      );
    onChanged(sql, game.id, game, now);
    if ("starts_at" in set) moved.push({ id: game.id, was: game.starts_at });
    out.changed.push(game.id);
    totals.updated++;
  }
  oneMovedPerPerson(core, teamId, moved);
  // A game an upload made and the file no longer has is named, wherever it falls, and never deleted.
  const missing = sql
    .exec<GameRow>(
      "SELECT * FROM games WHERE team_id = ? AND starts_at > ? AND archived_at IS NULL AND status = 'scheduled' AND game_ref LIKE ? ORDER BY starts_at, id",
      teamId,
      now,
      `${GAME_KEY}%`,
    )
    .toArray();
  for (const game of missing)
    if (
      !claimed.has(game.id) &&
      !out.inserted.includes(game.id) &&
      !hasPersonEdit(sql, game.id)
    )
      out.warnings.push(
        `${label(game.local_date, game.local_time, game.opponent)}: Not in the file.`,
      );
}

function uploadPlayers(
  core: Core,
  teamId: string,
  records: LeagueRosterRecord[],
  now: number,
  out: TeamUploadResult,
  totals: Totals,
) {
  const sql = core.storage.sql;
  const members = new Set(
    teamMembership(sql, teamId).map((entry) => entry.personId),
  );
  const everyone: Pool[] = livePool(sql);
  const pool: Pool[] = everyone.filter((person) => members.has(person.id));
  let index = indexOf(pool);
  let serverIndex = indexOf(everyone);
  for (const [at, record] of records.entries()) {
    const row: CsvRow = {
      line: at + 2,
      name: record.name,
      number: record.number,
      discord: "",
      cells: { C: "", W: "", D: "", G: "" },
    };
    const found = match(index, row);
    if ("id" in found) {
      const person = pool.find((entry) => entry.id === found.id);
      const mine = sql
        .exec(
          "SELECT 1 FROM team_players WHERE team_id = ? AND person_id = ? AND added_by = ?",
          teamId,
          found.id,
          UPLOAD_ORIGIN,
        )
        .toArray().length;
      const number = record.number.trim();
      // The number is the person's on every team: an upload changes it only while it is still the one it wrote.
      // What it wrote is compared with the stored number; `person.number` is the one worn.
      const stored = sql
        .exec<{ number: string | null }>(
          "SELECT number FROM people WHERE id = ?",
          found.id,
        )
        .toArray()[0]?.number;
      if (
        person &&
        mine &&
        number &&
        !sameNumber(numberOf(sql, found.id, teamId), number) &&
        core.storage.kv.get<string>(numberKey(found.id)) === stored
      ) {
        sql.exec("UPDATE people SET number = ? WHERE id = ?", number, found.id);
        core.storage.kv.put(numberKey(found.id), number);
        person.number = number;
        out.people.push(found.id);
        totals.updated++;
      } else totals.already++;
      continue;
    }
    if (found.reason !== "No match") {
      out.warnings.push(`${record.name}: ${found.reason}`);
      totals.skipped++;
      continue;
    }
    // Someone already on the server, on another team, is the same person: added to this team, not made again.
    const elsewhere = match(serverIndex, row);
    if ("id" in elsewhere) {
      const person = everyone.find((entry) => entry.id === elsewhere.id);
      if (
        !person ||
        normalizeName(person.name) !== normalizeName(record.name)
      ) {
        out.warnings.push(
          `${record.name}: May be ${person?.name ?? "someone"} on another team. Add them by hand.`,
        );
        totals.skipped++;
        continue;
      }
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, ?, ?)",
        teamId,
        person.id,
        UPLOAD_ORIGIN,
        now,
      );
      pool.push(person);
      index = indexOf(pool);
      out.people.push(person.id);
      out.adds.push(person.name);
      totals.added++;
      continue;
    }
    if (elsewhere.reason !== "No match") {
      out.warnings.push(`${record.name}: ${elsewhere.reason}`);
      totals.skipped++;
      continue;
    }
    const id = crypto.randomUUID();
    sql.exec(
      "INSERT INTO people (id, name, number, origin) VALUES (?, ?, ?, 'manual')",
      id,
      record.name.trim(),
      record.number.trim(),
    );
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, ?, ?)",
      teamId,
      id,
      UPLOAD_ORIGIN,
      now,
    );
    core.storage.kv.put(numberKey(id), record.number.trim());
    const created = {
      id,
      name: record.name.trim(),
      number: record.number.trim(),
      member: null,
    };
    pool.push(created);
    everyone.push(created);
    index = indexOf(pool);
    serverIndex = indexOf(everyone);
    out.people.push(id);
    out.adds.push(created.name);
    totals.added++;
  }
}

/**
 * A schedule or roster for a team with no league link (design 3.5): games become manual games of the team, players
 * its people, both marked with where they came from so a later upload may follow the file and a league may adopt them.
 * Runs in the caller's transaction; nothing here posts, the planner reads the rows as it does for a game added by hand.
 */
export function uploadForTeam(
  core: Core,
  teamId: string,
  teamName: string,
  kind: "schedule" | "roster",
  batch: SyncBatch,
  now: number,
  confirmMoves?: ConfirmedMove[],
): TeamUploadResult {
  if (!moduleOn(modulesOf(core.storage), "team"))
    throw new InputError(`${TEAMS_OFF}.`);
  const out: TeamUploadResult = {
    inserted: [],
    changed: [],
    adopted: [],
    held: [],
    people: [],
    added: 0,
    updated: 0,
    already: 0,
    skipped: 0,
    adds: [],
    moves: [],
    pending: [],
    told: 0,
    warnings: [],
    complete: batch.coverage.complete,
    summary: "",
  };
  const totals: Totals = { added: 0, updated: 0, already: 0, skipped: 0 };
  const zone =
    core.storage.kv.get<{ timeZone?: string }>("settings")?.timeZone ??
    DEFAULT_TIMEZONE;
  if (kind === "schedule")
    uploadGames(
      core,
      teamId,
      teamName,
      zone,
      batch.games ?? [],
      now,
      confirmMoves,
      out,
      totals,
    );
  else uploadPlayers(core, teamId, batch.roster ?? [], now, out, totals);
  out.told = toldByMoves(core.storage.sql, out.pending, now);
  totals.skipped += batch.warnings.length;
  out.warnings = [...batch.warnings, ...out.warnings];
  Object.assign(out, totals);
  out.summary = uploadSummary(
    kind === "schedule" ? "game" : "player",
    totals.added,
    totals.updated,
    totals.already,
    totals.skipped,
  );
  return out;
}
