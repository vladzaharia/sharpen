import { fixtureSide, type JerseyColors } from "../core/jerseys";
import { checkTeamText } from "../core/team-text";
import { InputError } from "../model";
import { namesOf } from "../people/facts";
import type { FilmSkip } from "./coaching/admission";
import { sheetReview } from "./coaching/film-standing";
import { checkForgotten } from "./coaching/forgotten";
import { supersedeScrimmageLinks } from "./coaching/scrimmage-conflicts";
import { disputeFilmConflicts } from "./coaching/storage";
import { validFilmDetail } from "./film-detail";
import { filmPlan } from "./film-plan";
import type { Film, Review } from "./film-types";
import { gamePeople } from "./gameday";
import { refreshHone } from "./hone";
import { onGameMerged } from "./league/game-merged";
import { attendanceAgrees, filmDateAgrees } from "./smartmatch/evidence";
import { lineupSettings } from "./smartmatch/method";
import { gameLines } from "./stats";

type Sql = Pick<SqlStorage, "exec">;
type Game = {
  id: string;
  team_id: string;
  starts_at: number;
  status: string;
  archived_at: number | null;
  gameday_revision: number;
  local_date: string;
};

function requireFilm(valid: unknown): asserts valid {
  if (!valid) throw new InputError("Check the player, game and video totals.");
}
function count(value: unknown, max: number, min = 0): number {
  requireFilm(
    typeof value === "number" &&
      Number.isInteger(value) &&
      value >= min &&
      value <= max,
  );
  return value;
}
function zone(value: unknown) {
  if (value === undefined) return;
  requireFilm(typeof value === "number" && value >= 0 && value <= 100);
  return value;
}
function plain(value: unknown, max: number) {
  requireFilm(
    typeof value === "string" &&
      value.length <= max &&
      !/[\p{Cc}\p{Cf}]/u.test(value.replaceAll("\n", "")),
  );
  return value.trim();
}
function parseFilm(value: unknown, date: string, kind: string): Film {
  requireFilm(value && typeof value === "object");
  const r = value as Film;
  const number = count(r.number, 99);
  requireFilm(
    r.role === "skater" || (r.role === "goalie" && kind !== "scrimmage"),
  );
  const url = plain(r.url, 160);
  requireFilm(
    !url ||
      (kind === "scrimmage" &&
        r.role === "skater" &&
        url === `https://skyblue-hockey.pages.dev/${date}/${number}/`),
  );
  const seconds = count(r.seconds, 21600, 1);
  const shifts = count(r.shifts, seconds, 1);
  const longest = count(r.longest, seconds, 1);
  requireFilm(longest * shifts >= seconds && longest + shifts - 1 <= seconds);
  const offensive = zone(r.offensive),
    defensive = zone(r.defensive);
  requireFilm((offensive ?? 0) + (defensive ?? 0) <= 101 && validFilmDetail(r));
  requireFilm(Array.isArray(r.partners) && r.partners.length <= 50);
  const seen = new Set([number]);
  const partners = r.partners.map((p) => {
    requireFilm(p && !seen.has(p.number));
    seen.add(p.number);
    return {
      number: count(p.number, 99),
      seconds: count(p.seconds, seconds, 1),
    };
  });
  return {
    number,
    role: r.role,
    url,
    seconds,
    shifts,
    longest,
    neutral: r.neutral,
    located: r.located,
    shiftSeconds: r.shiftSeconds,
    estimatedEdges: r.estimatedEdges,
    goalsFor: count(r.goalsFor, 99),
    goalsAgainst: count(r.goalsAgainst, 99),
    offensive,
    defensive,
    partners,
    focus: r.focus === undefined ? undefined : plain(r.focus, 240),
  };
}

/** Unmarked attendance is normal at a scrimmage. An actual conflict rules
 * the player out until the attendance record is corrected. */
export function filmPeople(sql: Sql, game: Pick<Game, "id" | "team_id">) {
  const people = new Set(gamePeople(sql, game));
  for (const row of sql.exec<{ person_id: string }>(
    `SELECT a.person_id FROM attendance a WHERE a.game_id=? AND NOT (${attendanceAgrees})`,
    game.id,
  ))
    people.delete(row.person_id);
  return people;
}

/** Replace one reviewed session atomically inside the captain operation. */
export function saveFilm(
  sql: Sql,
  game: Game,
  payload: Record<string, unknown>,
  actor: string,
  now: number,
) {
  if (!lineupSettings(sql, game.team_id).honePlusEnabled)
    throw new InputError("Game film is unavailable.");
  if (game.gameday_revision !== payload.revision || game.id !== payload.gameId)
    throw new InputError("This game changed. Reload and try again.");
  requireFilm(
    !game.archived_at &&
      game.starts_at <= now &&
      ["scheduled", "final"].includes(game.status),
  );
  const kind = sql
    .exec<{ kind: string }>("SELECT kind FROM games WHERE id=?", game.id)
    .one().kind;
  const note = plain(payload.note, 600);
  checkTeamText(note, "note");
  const entries = payload.reports;
  requireFilm(Array.isArray(entries) && entries.length <= 50);
  const eligible = filmPeople(sql, game);
  const jerseys = new Set<number>();
  const rows = entries.map((entry) => {
    requireFilm(entry && eligible.delete(entry.personId));
    const report = parseFilm(entry.report, game.local_date, kind);
    if (report.focus) checkTeamText(report.focus, "focus");
    requireFilm(!jerseys.has(report.number));
    jerseys.add(report.number);
    return { personId: entry.personId, report };
  });
  checkForgotten(
    sql,
    actor,
    rows.map((r) => ({ personId: r.personId, number: r.report.number })),
  );
  // Retire links covered by a previous import even when the replacement is empty.
  if (kind === "scrimmage") supersedeScrimmageLinks(sql, game.team_id, game.id);
  sql.exec("DELETE FROM game_film WHERE game_id=?", game.id);
  sql.exec("DELETE FROM film_notes WHERE game_id=?", game.id);
  for (const row of rows)
    sql.exec(
      "INSERT INTO game_film(game_id,person_id,report) VALUES (?,?,?)",
      game.id,
      row.personId,
      JSON.stringify(row.report),
    );
  if (kind === "scrimmage" && rows.length)
    supersedeScrimmageLinks(sql, game.team_id, game.id);
  disputeFilmConflicts(sql, game.id);
  if (note)
    sql.exec(
      "INSERT INTO film_notes(game_id,note) VALUES (?,?)",
      game.id,
      note,
    );
  sql.exec(
    "INSERT INTO team_audit(team_id,subject,after,actor_id,at) VALUES (?,?,?,?,?)",
    game.team_id,
    "film",
    game.id,
    actor,
    now * 1000,
  );
  refreshHone(sql, now, game.team_id);
}

function history(
  sql: Sql,
  teamId: string,
  until: number,
  personId: string | null,
) {
  return sql
    .exec<{
      gameId: string;
      personId: string;
      report: string;
      startsAt: number;
      kind: string;
    }>(
      `
 WITH ranked AS (
 SELECT g.id gameId,g.starts_at startsAt,g.kind,f.person_id personId,f.report,
 row_number() OVER (PARTITION BY f.person_id,json_extract(f.report,'$.role') ORDER BY g.starts_at DESC,g.id DESC) n
 FROM game_film f JOIN games g ON g.id=f.game_id
 LEFT JOIN attendance a ON a.game_id=f.game_id AND a.person_id=f.person_id
 WHERE ${attendanceAgrees} AND ${filmDateAgrees} AND g.team_id=?1 AND g.starts_at<=?2 AND g.archived_at IS NULL
 AND g.status IN ('final','scheduled') AND (?3 IS NULL OR f.person_id=?3)
 AND (g.kind!='scrimmage' OR json_extract(f.report,'$.role')='skater'))
 SELECT gameId,personId,report,startsAt,kind FROM ranked WHERE n<=10 ORDER BY startsAt DESC,gameId DESC`,
      teamId,
      until,
      personId,
    )
    .toArray()
    .map(({ report, ...ids }): Review => ({ ...JSON.parse(report), ...ids }));
}

export function playerFilm(
  sql: Sql,
  teamId: string,
  personId: string,
  now: number,
): Review[] {
  if (!lineupSettings(sql, teamId).honePlusEnabled) return [];
  const current = history(sql, teamId, now, personId);
  const archived = sql
    .exec<{
      gameId: string;
      report: string;
      startsAt: number;
      archiveRevision: number;
    }>(
      `SELECT game_id gameId,report,starts_at startsAt,revision archiveRevision FROM confirmed_scrimmage_film
     WHERE team_id=? AND person_id=? AND ends_at<=? ORDER BY starts_at DESC LIMIT 10`,
      teamId,
      personId,
      now,
    )
    .toArray()
    .map(
      ({ report, ...entry }): Review => ({
        ...JSON.parse(report),
        ...entry,
        personId,
        kind: "scrimmage",
      }),
    );
  if (!archived.length) return current;
  const seen = { skater: 0, goalie: 0 };
  return [...current, ...archived]
    .sort((a, b) => b.startsAt - a.startsAt || a.gameId.localeCompare(b.gameId))
    .filter((r) => ++seen[r.role] <= 10);
}

export function filmView(
  sql: Sql,
  game: Game & {
    kind: string;
    home: number | null;
    rink: string;
    ends_at: number;
  },
  now: number,
  ids: string[],
  jerseyColors?: JerseyColors,
) {
  const groups = new Map<string, Review[]>();
  const eligible = new Set(ids);
  for (const row of history(
    sql,
    game.team_id,
    Math.min(now, game.starts_at),
    null,
  )) {
    if (
      !eligible.has(row.personId) ||
      (game.kind === "scrimmage" && row.role !== "skater")
    )
      continue;
    const key = JSON.stringify([row.personId, row.role]);
    const rows = groups.get(key) ?? [];
    if (row.gameId === game.id) rows.unshift(row);
    else rows.push(row);
    groups.set(key, rows);
  }
  const names = namesOf(
    sql,
    [...groups.values()].flatMap((rows) => rows.map((row) => row.personId)),
  );
  const reviews = Array.from(groups.values(), (rows) => {
    const latest = rows[0] as Review;
    const name = names.get(latest.personId) ?? "Player";
    const line = gameLines(sql, latest.personId, [latest.gameId]).get(
      latest.gameId,
    );
    return {
      ...latest,
      name,
      official: line?.goalie === (latest.role === "goalie") ? line : undefined,
      plan: filmPlan(rows),
    };
  });
  const scout = sql
    .exec<{ gameId: string; startsAt: number; note: string }>(
      `
 SELECT g.id gameId,g.starts_at startsAt,n.note FROM games target
 JOIN games g ON g.team_id=target.team_id JOIN film_notes n ON n.game_id=g.id
 WHERE target.id=? AND g.starts_at<target.starts_at AND g.starts_at<=?
 AND g.status IN ('scheduled','final') AND g.archived_at IS NULL
 AND CASE WHEN target.opponent_team_id IS NOT NULL THEN g.opponent_team_id=target.opponent_team_id
 WHEN target.opponent_ref IS NOT NULL THEN g.opponent_ref=target.opponent_ref AND g.provider IS target.provider AND g.league_ref IS target.league_ref
 ELSE trim(target.opponent)<>'' AND trim(g.opponent)=trim(target.opponent) COLLATE NOCASE END
 ORDER BY g.starts_at DESC,g.id DESC LIMIT 10`,
      game.id,
      now,
    )
    .toArray();
  const note =
    sql
      .exec<{ note: string }>(
        "SELECT note FROM film_notes WHERE game_id=?",
        game.id,
      )
      .toArray()[0]?.note ?? "";
  // Schedule and kit are visual hints. Neither is a reviewed identity,
  // and neither becomes part of the saved player reports.
  const expectedSide = fixtureSide(game);
  // Why no review was ordered by itself: only while that still is so.
  const missing = sql
    .exec<{ reason: FilmSkip }>(
      `SELECT a.reason FROM hone_film_auto a JOIN team_hone h ON h.team_id=a.team_id
 WHERE a.team_id=? AND a.game_id=? AND a.job IS NULL AND a.reason IS NOT NULL AND h.film_auto=1
 AND NOT EXISTS(SELECT 1 FROM hone_jobs j WHERE j.team_id=a.team_id AND j.game_id=a.game_id
 AND j.request->>'$.goalieCamera' IS NULL AND j.state<>'cancelled')`,
      game.team_id,
      game.id,
    )
    .toArray()[0]?.reason;
  const other = missing === "reviewed" ? sheetReview(sql, game) : undefined;
  return {
    ...(missing && (missing !== "reviewed" || other) && { missing }),
    ...(other?.gameId && { reviewed: other.gameId }),
    reviews,
    scout,
    note,
    ...(jerseyColors && { jerseyColors }),
    ...(expectedSide && { expectedSide }),
  };
}

// Preserve a reviewed session as a unit. Mixing two jersey maps could
// attribute a partner’s shared ice to someone else.
onGameMerged(
  "film",
  (sql, from, to) => {
    if (
      !sql.exec("SELECT 1 FROM game_film WHERE game_id=? LIMIT 1", to).toArray()
        .length
    ) {
      sql.exec("UPDATE game_film SET game_id=? WHERE game_id=?", to, from);
    }
    sql.exec("DELETE FROM game_film WHERE game_id=?", from);
    sql.exec(
      "UPDATE OR IGNORE film_notes SET game_id=? WHERE game_id=?",
      to,
      from,
    );
    sql.exec("DELETE FROM film_notes WHERE game_id=?", from);
  },
  { tables: ["game_film", "film_notes"] },
);
