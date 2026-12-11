import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../../core/module";
import { ACTIVE_FROM, activeWhere, teamZone } from "./active";
import { DAY_S, leagueDate, type Planner, resolver } from "./plan";
import type { LeagueDivisionRecord } from "./provider";
import { jobId, leagueSource } from "./source";
import type { JobPayload } from "./sync";

/**
 * The weekly division read (smartmatch design I): other players' skater rows and the division's results, kept as inputs
 * for a later rating pass. Nothing here is shown, no person is made for these players and nothing links them to a user.
 *
 * Results are not read yet: no source fills `results`, so `divisionResults` returns an empty list. Thinness counts only
 * skater-games, so an empty list means "not read", never "no games played".
 */

/** Below this many stored skater-games a division is thin: the next division in the source's order is read too. */
export const DIVISION_THIN = 1200;
/** Neighbours borrowed at most, each only while the one before is thin. */
const MAX_STEPS = 3;
/** A division is read at most once in this long, and new divisions are begun at most this many a league day. */
const READ_EVERY = 7 * DAY_S;
const ROOTS_PER_DAY = 4;

type Sql = Core["storage"]["sql"];
export type DivisionSeason = {
  provider: string;
  leagueRef: string;
  seasonRef: string;
};

/**
 * Rows of a person who asked to be forgotten are never stored or read: the person's lineup tombstone (`lineup_excluded`)
 * names them through their league link. A tombstone of the league player reference alone does not exist, so a person
 * whose link was cleared before or after asking to be forgotten is not matched.
 */
const NOT_FORGOTTEN = (table: string) =>
  `NOT EXISTS (SELECT 1 FROM player_league_links k JOIN lineup_excluded x ON x.person_id = k.person_id WHERE k.provider = ${table}.provider AND k.league_ref = ${table}.league_ref AND k.player_ref = ${table}.player_ref)`;

const ofSeason = (season: DivisionSeason, division: string) => [
  season.provider,
  season.leagueRef,
  season.seasonRef,
  division,
];
const WHERE_DIVISION =
  "provider = ? AND league_ref = ? AND season_ref = ? AND division_ref = ?";

/** Skater-games stored for a division: plain games played, no recency or opponent weight yet. */
export function divisionWeight(
  sql: Sql,
  season: DivisionSeason,
  divisionRef: string,
): number {
  return sql
    .exec<{ n: number }>(
      `SELECT COALESCE(SUM(games), 0) AS n FROM division_skaters WHERE ${WHERE_DIVISION}`,
      ...ofSeason(season, divisionRef),
    )
    .one().n;
}

/** Whether a division holds too few skater-games to rate from alone. A division never read is thin. */
export const divisionIsThin = (
  sql: Sql,
  season: DivisionSeason,
  divisionRef: string,
): boolean => divisionWeight(sql, season, divisionRef) < DIVISION_THIN;

export type DivisionSkater = {
  leagueTeamRef: string;
  playerRef: string;
  name: string;
  games: number;
  goals: number;
  assists: number;
  points: number;
  pim: number;
};
export type DivisionGoalie = {
  leagueTeamRef: string;
  playerRef: string;
  name: string;
  games: number;
  savePct: number | null;
  goalsAgainst: number;
};
export type DivisionResult = {
  gameRef: string;
  homeRef: string;
  awayRef: string;
  homeScore: number;
  awayScore: number;
};

/** The stored skaters of a division, or of one team in it, leaving out anyone who asked to be forgotten. */
export function divisionSkaters(
  sql: Sql,
  season: DivisionSeason,
  divisionRef: string,
  leagueTeamRef?: string,
): DivisionSkater[] {
  return sql
    .exec<DivisionSkater>(
      `SELECT league_team_ref AS leagueTeamRef, player_ref AS playerRef, name, games, goals, assists, points, pim FROM division_skaters WHERE ${WHERE_DIVISION}${leagueTeamRef === undefined ? "" : " AND league_team_ref = ?"} AND ${NOT_FORGOTTEN("division_skaters")} ORDER BY league_team_ref, player_ref`,
      ...ofSeason(season, divisionRef),
      ...(leagueTeamRef === undefined ? [] : [leagueTeamRef]),
    )
    .toArray();
}

/** The players of one team in a division: its skaters and goalies, leaving out anyone who asked to be forgotten. */
export function divisionTeamPlayers(
  sql: Sql,
  season: DivisionSeason,
  divisionRef: string,
  leagueTeamRef: string,
): { skaters: DivisionSkater[]; goalies: DivisionGoalie[] } {
  return {
    skaters: divisionSkaters(sql, season, divisionRef, leagueTeamRef),
    goalies: sql
      .exec<DivisionGoalie>(
        `SELECT league_team_ref AS leagueTeamRef, player_ref AS playerRef, name, games, save_pct AS savePct, goals_against AS goalsAgainst FROM division_goalies WHERE ${WHERE_DIVISION} AND league_team_ref = ? AND ${NOT_FORGOTTEN("division_goalies")} ORDER BY player_ref`,
        ...ofSeason(season, divisionRef),
        leagueTeamRef,
      )
      .toArray(),
  };
}

/** The final games stored for a division. */
export function divisionResults(
  sql: Sql,
  season: DivisionSeason,
  divisionRef: string,
): DivisionResult[] {
  return sql
    .exec<DivisionResult>(
      `SELECT game_ref AS gameRef, home_ref AS homeRef, away_ref AS awayRef, home_score AS homeScore, away_score AS awayScore FROM division_results WHERE ${WHERE_DIVISION} ORDER BY game_ref`,
      ...ofSeason(season, divisionRef),
    )
    .toArray();
}

/** A season a read may still store into: a team links it and it is not archived. A response that comes after is dropped. */
export function seasonOpen(sql: Sql, payload: JobPayload): boolean {
  return (
    sql
      .exec(
        "SELECT 1 FROM team_league_links l WHERE l.provider = ? AND l.league_ref = ? AND l.season_ref = ? AND NOT EXISTS (SELECT 1 FROM league_seasons s WHERE s.provider = l.provider AND s.league_ref = l.league_ref AND s.season_ref = l.season_ref AND s.state = 'archived') LIMIT 1",
        payload.provider,
        payload.leagueRef,
        payload.seasonRef,
      )
      .toArray().length > 0
  );
}

/** The subject of a division's jobs, from the division itself and never from what a source calls its job. */
export const divisionJobKey = (payload: JobPayload) =>
  `${payload.provider}:${payload.leagueRef}:${payload.seasonRef}:${encodeURIComponent(payload.divisionRef ?? "")}`;

const keyOf = (payload: JobPayload) => [
  payload.provider,
  payload.leagueRef,
  payload.seasonRef,
  payload.divisionRef ?? "",
];

/** A division read that found nothing (a page that is not there, or empty): it counts as read, so a thin division can borrow. */
export function recordEmptyRead(sql: Sql, payload: JobPayload, now: number) {
  sql.exec(
    "INSERT OR REPLACE INTO division_reads (provider, league_ref, season_ref, division_ref, fetched_at) VALUES (?, ?, ?, ?, ?)",
    ...keyOf(payload),
    now,
  );
}

/** The standings page a season's division menu gave for a division, or undefined while the menu is not stored. */
const standingsRefOf = (sql: Sql, season: DivisionSeason, division: string) =>
  sql
    .exec<{ standings_ref: string }>(
      `SELECT standings_ref FROM division_pages WHERE ${WHERE_DIVISION}`,
      ...ofSeason(season, division),
    )
    .toArray()[0]?.standings_ref;

/**
 * Stores one page of a division read inside the job's transaction. A listed team's rows are replaced whole; results are
 * kept by game. Players who asked to be forgotten are left out. Returns why the page cannot be stored, or null.
 */
export function applyDivision(
  sql: Sql,
  payload: JobPayload,
  record: LeagueDivisionRecord,
  now: number,
): string | null {
  const divisionRef = payload.divisionRef ?? "";
  if (!divisionRef || record.divisionRef !== divisionRef)
    return "division mismatch";
  const key = keyOf(payload);
  const teams = new Set(record.teams ?? []);
  for (const row of [...(record.skaters ?? []), ...(record.goalies ?? [])])
    if (!teams.has(row.leagueTeamRef)) return "player row of an unlisted team";
  const forgotten = new Set(
    sql
      .exec<{ player_ref: string }>(
        "SELECT k.player_ref FROM player_league_links k JOIN lineup_excluded x ON x.person_id = k.person_id WHERE k.provider = ? AND k.league_ref = ?",
        payload.provider,
        payload.leagueRef,
      )
      .toArray()
      .map((row) => row.player_ref),
  );
  for (const team of teams)
    for (const table of ["division_skaters", "division_goalies"])
      sql.exec(
        `DELETE FROM ${table} WHERE ${WHERE_DIVISION} AND league_team_ref = ?`,
        ...key,
        team,
      );
  for (const row of record.skaters ?? [])
    if (!forgotten.has(row.playerRef))
      sql.exec(
        "INSERT OR REPLACE INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, name, games, goals, assists, points, pim, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ...key,
        row.leagueTeamRef,
        row.playerRef,
        row.name,
        row.games,
        row.goals,
        row.assists,
        row.goals + row.assists,
        row.pim,
        now,
      );
  for (const row of record.goalies ?? [])
    if (!forgotten.has(row.playerRef))
      sql.exec(
        "INSERT OR REPLACE INTO division_goalies (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, name, games, save_pct, goals_against, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ...key,
        row.leagueTeamRef,
        row.playerRef,
        row.name,
        row.games,
        row.savePct,
        row.goalsAgainst,
        now,
      );
  for (const game of record.results ?? [])
    sql.exec(
      "INSERT OR REPLACE INTO division_results (provider, league_ref, season_ref, division_ref, game_ref, home_ref, away_ref, home_score, away_score, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ...key,
      game.gameRef,
      game.homeRef,
      game.awayRef,
      game.homeScore,
      game.awayScore,
      now,
    );
  if (record.directory?.length) {
    sql.exec(
      "DELETE FROM division_pages WHERE provider = ? AND league_ref = ? AND season_ref = ?",
      key[0],
      key[1],
      key[2],
    );
    for (const page of record.directory)
      sql.exec(
        "INSERT OR REPLACE INTO division_pages (provider, league_ref, season_ref, division_ref, standings_ref) VALUES (?, ?, ?, ?, ?)",
        key[0],
        key[1],
        key[2],
        page.divisionRef,
        page.standingsRef,
      );
  }
  // A page that lists no teams (the season's menu alone) is not a read of the division.
  if (record.teams) recordEmptyRead(sql, payload, now);
  return null;
}

/** The Monday of a league date, as `YYYY-MM-DD`. */
const mondayOf = (date: string) => {
  const day = Temporal.PlainDate.from(date);
  return day.subtract({ days: day.dayOfWeek - 1 }).toString();
};

/**
 * Plans the weekly division read, per open season of a source that offers it: the divisions this server's teams play in,
 * then the source's neighbours of each, nearest first, while the one before is thin (a few at most). The engine owns the
 * rules: it names each job for the division and the week, sets the division and week in its payload, and decides from
 * stored state alone whether a division is read this week or under way. A page robots.txt bars is planned all the same,
 * so the send is skipped with its reason; it is not asked for again until next week.
 */
export function planDivisions(core: Core, p: Planner) {
  const { sql, now } = p;
  for (const season of sql
    .exec<{
      provider: string;
      league_ref: string;
      season_ref: string;
      team_id: string;
    }>(
      `SELECT l.provider, l.league_ref, l.season_ref, MIN(l.team_id) AS team_id FROM ${ACTIVE_FROM}
         LEFT JOIN league_seasons ls ON ls.provider = l.provider AND ls.league_ref = l.league_ref AND ls.season_ref = l.season_ref
         WHERE ${activeWhere(core.env)} AND l.sync = 'auto' AND COALESCE(ls.state, '') <> 'archived'
         GROUP BY l.provider, l.league_ref, l.season_ref`,
    )
    .toArray()) {
    const source = leagueSource(season.provider);
    if (!source?.divisionStats) continue;
    const ref: DivisionSeason = {
      provider: season.provider,
      leagueRef: season.league_ref,
      seasonRef: season.season_ref,
    };
    const divisionsOf = (own: boolean) =>
      sql
        .exec<{ division: string }>(
          `SELECT DISTINCT t.division FROM league_teams t WHERE t.provider = ? AND t.league_ref = ? AND t.season_ref = ? AND t.division <> ''${
            own
              ? ` AND EXISTS (SELECT 1 FROM ${ACTIVE_FROM} WHERE l.provider = t.provider AND l.league_ref = t.league_ref AND l.season_ref = t.season_ref AND l.league_team_ref = t.league_team_ref AND ${activeWhere(core.env)})`
              : ""
          } ORDER BY t.division`,
          season.provider,
          season.league_ref,
          season.season_ref,
        )
        .toArray()
        .map((row) => row.division);
    const own = divisionsOf(true);
    if (!own.length) continue;
    // The divisions the season's menu names count too, so a server with one team still borrows its neighbours.
    const known = new Set([
      ...divisionsOf(false),
      ...sql
        .exec<{ division_ref: string }>(
          "SELECT division_ref FROM division_pages WHERE provider = ? AND league_ref = ? AND season_ref = ?",
          season.provider,
          season.league_ref,
          season.season_ref,
        )
        .toArray()
        .map((row) => row.division_ref),
    ]);
    const readAt = (division: string) =>
      sql
        .exec<{ at: number }>(
          `SELECT fetched_at AS at FROM division_reads WHERE ${WHERE_DIVISION}`,
          ...ofSeason(ref, division),
        )
        .toArray()[0]?.at;
    const running = (division: string) =>
      sql
        .exec(
          "SELECT 1 FROM league_jobs WHERE kind = 'division-stats' AND state IN ('due','waiting') AND json_extract(payload, '$.provider') = ? AND json_extract(payload, '$.leagueRef') = ? AND json_extract(payload, '$.seasonRef') = ? AND json_extract(payload, '$.divisionRef') = ? LIMIT 1",
          ...ofSeason(ref, division),
        )
        .toArray().length > 0;
    /** Read and nothing of it still on its way: its stored rows say how thin it is. */
    const settled = (division: string) =>
      readAt(division) !== undefined && !running(division);
    const targets = new Set(own);
    for (const division of own) {
      const near = [
        ...new Set(source.divisionNeighbours?.(division) ?? []),
      ].filter((d) => d !== division && known.has(d));
      let from = division;
      for (const next of near.slice(0, MAX_STEPS)) {
        if (!settled(from) || !divisionIsThin(sql, ref, from)) break;
        targets.add(next);
        from = next;
      }
    }
    const zone = teamZone(sql, season.team_id, season.provider);
    const week = `w${mondayOf(leagueDate(now, zone))}`;
    const roots = () =>
      sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM league_jobs WHERE kind = 'division-stats' AND json_extract(payload, '$.next') IS NULL AND updated_at >= ?",
          p.dayStart(zone) / 1000,
        )
        .one().n;
    const resolve = resolver(p, source, {
      ...ref,
      leagueTeamRef: "",
    });
    let used = roots();
    for (const division of targets) {
      const [job] = resolve({
        kind: "division",
        link: { teamId: season.team_id, ...ref, leagueTeamRef: "" },
        divisionRef: division,
        week,
      });
      if (!job || job.spec.kind !== "division-stats") continue;
      const standingsRef = standingsRefOf(sql, ref, division);
      const payload = {
        ...job.payload,
        divisionRef: division,
        week,
        ...(standingsRef ? { standingsRef } : {}),
      };
      const id = jobId("division-stats", divisionJobKey(payload), week);
      const last = readAt(division);
      if (last !== undefined && now - last < READ_EVERY) continue;
      p.wanted.add(id);
      if (running(division) || p.stateOf(id) !== "") continue;
      if (used >= ROOTS_PER_DAY) continue;
      used++;
      p.add(
        { team_id: season.team_id },
        id,
        "division-stats",
        now,
        job.spec.cls,
        payload,
      );
    }
  }
}
