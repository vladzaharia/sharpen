import { Temporal } from "@js-temporal/polyfill";
import { TEAMS_OFF } from "../../copy";
import type { Core } from "../../core/module";
import { moduleOn, modulesOf } from "../../core/module-registry";
import { InputError } from "../../errors";
import { type GameRow, onChanged } from "../games";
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
import { LEAGUE_ZONE } from "./sync";
import { normalizeName } from "./util";

const NEAR_SECONDS = 90 * 60;
const DEFAULT_MINUTES = 75;
/** `team_players.added_by` of a player an upload created: a later upload may change that player's number. */
export const UPLOAD_ORIGIN = "upload";
/** `games.game_ref` of a game an upload created; a league adopting the game replaces it. */
const GAME_KEY = "upload:";

export type TeamUploadResult = {
  inserted: string[];
  changed: string[];
  adopted: string[];
  held: string[];
  /** Ids of the people added. */
  people: string[];
  added: number;
  updated: number;
  skipped: number;
  warnings: string[];
  complete: boolean;
  summary: string;
};

const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** What happened, in words: "2 games added, 1 updated, 3 skipped". */
export function uploadSummary(
  noun: string,
  added: number,
  updated: number,
  skipped: number,
) {
  const parts = [
    added ? `${plural(added, noun)} added` : "",
    updated ? `${updated} updated` : "",
    skipped ? `${skipped} skipped` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "Nothing new in that file";
}

/** A local date and time in the team's zone; a time that does not exist or happens twice is refused, never guessed. */
function instantOf(date: string, time: string): number | null {
  try {
    return Math.floor(
      Temporal.PlainDateTime.from(`${date}T${time}`, {
        overflow: "reject",
      }).toZonedDateTime(LEAGUE_ZONE, { disambiguation: "reject" })
        .epochMilliseconds / 1000,
    );
  } catch {
    return null;
  }
}

const hasPersonEdit = (sql: SqlStorage, id: string) =>
  sql
    .exec(
      "SELECT 1 FROM game_changes WHERE game_id = ? AND source = 'person' LIMIT 1",
      id,
    )
    .toArray().length > 0;

type Totals = { added: number; updated: number; skipped: number };

function uploadGames(
  core: Core,
  teamId: string,
  teamName: string,
  records: LeagueGameRecord[],
  now: number,
  out: TeamUploadResult,
  totals: Totals,
) {
  const sql = core.storage.sql;
  const ours = normalizeName(teamName);
  for (const record of records) {
    const side =
      normalizeName(record.home.name) === ours
        ? "home"
        : normalizeName(record.away.name) === ours
          ? "away"
          : null;
    if (!side) {
      totals.skipped++;
      continue;
    }
    const opponent = (side === "home" ? record.away : record.home).name.trim();
    const label = `${record.localDate} ${record.localTime} ${opponent}`;
    const startsAt = instantOf(record.localDate, record.localTime);
    if (startsAt === null) {
      out.warnings.push(
        `${label}: that time doesn't exist or happens twice. Add it by hand.`,
      );
      totals.skipped++;
      continue;
    }
    const key = `${GAME_KEY}${record.localDate}T${record.localTime}:${normalizeName(opponent).replace(/ /g, "-")}`;
    const kind = record.practice ? "practice" : "game";
    const home = side === "home" ? 1 : 0;
    const rink = record.rink.trim();
    const near = sql
      .exec<GameRow>(
        "SELECT * FROM games WHERE team_id = ? AND local_date = ? AND archived_at IS NULL ORDER BY starts_at",
        teamId,
        record.localDate,
      )
      .toArray()
      .find(
        (game) =>
          Math.abs(game.starts_at - startsAt) <= NEAR_SECONDS &&
          (game.opponent === "" ||
            normalizeName(game.opponent) === normalizeName(opponent)),
      );
    if (!near) {
      const id = crypto.randomUUID();
      const minutes = gameSettings(sql, teamId).game_minutes ?? DEFAULT_MINUTES;
      sql.exec(
        `INSERT INTO games (id, team_id, game_ref, starts_at, ends_at, time_zone, local_date, local_time, rink, opponent,
           home, kind, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?)`,
        id,
        teamId,
        key,
        startsAt,
        startsAt + minutes * 60,
        LEAGUE_ZONE,
        record.localDate,
        record.localTime,
        rink,
        opponent,
        home,
        kind,
        now,
        now,
      );
      out.inserted.push(id);
      totals.added++;
      continue;
    }
    // A game a person added or edited, or one called off, is theirs; only an untouched uploaded game follows the file.
    const own =
      near.game_ref?.startsWith(GAME_KEY) &&
      near.status === "scheduled" &&
      !hasPersonEdit(sql, near.id);
    const set: Record<string, string | number> = {};
    if (own) {
      if (near.starts_at !== startsAt) {
        set.starts_at = startsAt;
        set.ends_at = startsAt + (near.ends_at - near.starts_at);
        set.local_date = record.localDate;
        set.local_time = record.localTime;
        set.previous_starts_at = near.starts_at;
        set.moved_at = now;
      }
      if (near.rink !== rink) set.rink = rink;
      if (near.opponent !== opponent) set.opponent = opponent;
      if (near.home !== home) set.home = home;
      if (near.kind !== kind) set.kind = kind;
    }
    const columns = Object.keys(set);
    if (!own || !columns.length) {
      totals.skipped++;
      continue;
    }
    set.game_ref = key;
    set.revision = near.revision + 1;
    set.updated_at = now;
    const keys = Object.keys(set);
    sql.exec(
      `UPDATE games SET ${keys.map((name) => `${name} = ?`).join(", ")} WHERE id = ?`,
      ...keys.map((name) => set[name] as string | number),
      near.id,
    );
    for (const name of columns)
      sql.exec(
        "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES (?, ?, 'upload', ?, ?, ?, NULL)",
        near.id,
        now,
        name,
        String((near as unknown as Record<string, unknown>)[name] ?? ""),
        String(set[name]),
      );
    onChanged(sql, near.id, near, now);
    out.changed.push(near.id);
    totals.updated++;
  }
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
  const pool: Pool[] = livePool(sql).filter((person) => members.has(person.id));
  let index = indexOf(pool);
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
      if (person && mine && number && person.number !== number) {
        sql.exec("UPDATE people SET number = ? WHERE id = ?", number, found.id);
        person.number = number;
        out.people.push(found.id);
        totals.updated++;
      } else totals.skipped++;
      continue;
    }
    if (found.reason !== "No match") {
      out.warnings.push(`${record.name}: ${found.reason.toLowerCase()}`);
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
    pool.push({
      id,
      name: record.name.trim(),
      number: record.number.trim(),
      member: null,
    });
    index = indexOf(pool);
    out.people.push(id);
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
    skipped: 0,
    warnings: [],
    complete: batch.coverage.complete,
    summary: "",
  };
  const totals: Totals = { added: 0, updated: 0, skipped: 0 };
  if (kind === "schedule")
    uploadGames(core, teamId, teamName, batch.games ?? [], now, out, totals);
  else uploadPlayers(core, teamId, batch.roster ?? [], now, out, totals);
  totals.skipped += batch.warnings.length;
  out.warnings = [...batch.warnings, ...out.warnings];
  Object.assign(out, totals);
  out.summary = uploadSummary(
    kind === "schedule" ? "game" : "player",
    totals.added,
    totals.updated,
    totals.skipped,
  );
  return out;
}
