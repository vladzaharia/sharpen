import type { Core } from "../../core/module";
import { mondayOf } from "../../local-time";
import { logStrength } from "../strength/read";
import { ACTIVE_FROM, activeWhere, teamZone } from "./active";
import { visibleDivisionPlayer } from "./division-rows";
import { DAY_S, leagueDate, type Planner, resolver } from "./plan";
import type { LeagueDivisionRecord } from "./provider";
import { type JobSpec, jobId, leagueSource } from "./source";
import type { JobPayload } from "./sync";

/**
 * The weekly division read (smartmatch design I): other players' skater rows and the division's results, kept as inputs
 * for a later rating pass. Nothing here is shown, no person is made for these players and nothing links them to a user.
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
      `SELECT COALESCE(SUM(games), 0) AS n FROM division_skaters WHERE ${WHERE_DIVISION} AND ${visibleDivisionPlayer("division_skaters")}`,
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
  localStart: string | null;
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
      `SELECT league_team_ref AS leagueTeamRef, player_ref AS playerRef, name, games, goals, assists, points, pim FROM division_skaters WHERE ${WHERE_DIVISION}${leagueTeamRef === undefined ? "" : " AND league_team_ref = ?"} AND ${visibleDivisionPlayer("division_skaters")} ORDER BY league_team_ref, player_ref`,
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
        `SELECT league_team_ref AS leagueTeamRef, player_ref AS playerRef, name, games, save_pct AS savePct, goals_against AS goalsAgainst FROM division_goalies WHERE ${WHERE_DIVISION} AND league_team_ref = ? AND ${visibleDivisionPlayer("division_goalies")} ORDER BY player_ref`,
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
      `SELECT game_ref AS gameRef, home_ref AS homeRef, away_ref AS awayRef, home_score AS homeScore, away_score AS awayScore, local_start AS localStart FROM division_results WHERE ${WHERE_DIVISION} ORDER BY game_ref`,
      ...ofSeason(season, divisionRef),
    )
    .toArray();
}

/** A season a read may still store into: a team links it and it is not archived. A response that comes after is dropped. */
export function seasonOpen(sql: Sql, payload: JobPayload): boolean {
  return (
    sql
      .exec(
        "SELECT 1 FROM available_league_links l WHERE l.provider = ? AND l.league_ref = ? AND l.season_ref = ? AND NOT EXISTS (SELECT 1 FROM league_seasons s WHERE s.provider = l.provider AND s.league_ref = l.league_ref AND s.season_ref = l.season_ref AND s.state = 'archived') LIMIT 1",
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

/** A missing standings page is rediscovered from the season directory at the next weekly read. */
export function dropMissingStandings(sql: Sql, payload: JobPayload) {
  if (payload.standingsRef)
    sql.exec(
      `DELETE FROM division_pages WHERE ${WHERE_DIVISION} AND standings_ref = ?`,
      ...keyOf(payload),
      payload.standingsRef,
    );
}

/** Only a whole read can establish that the division is thin enough to borrow a neighbour. A page of no week is none. */
export function finishDivisionRead(sql: Sql, payload: JobPayload, now: number) {
  if (
    !payload.week ||
    sql
      .exec(
        "SELECT 1 FROM league_jobs WHERE kind = 'division-stats' AND state <> 'done' AND json_extract(payload, '$.provider') = ? AND json_extract(payload, '$.leagueRef') = ? AND json_extract(payload, '$.seasonRef') = ? AND json_extract(payload, '$.divisionRef') = ? AND json_extract(payload, '$.week') = ? LIMIT 1",
        ...keyOf(payload),
        payload.week,
      )
      .toArray().length
  )
    return false;
  sql.exec(
    "INSERT OR REPLACE INTO division_reads (provider, league_ref, season_ref, division_ref, fetched_at) VALUES (?, ?, ?, ?, ?)",
    ...keyOf(payload),
    now,
  );
  logStrength(sql, payload);
  return true;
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
        "SELECT player_ref FROM excluded_league_players WHERE provider = ? AND league_ref = ?",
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
      // Each team's page names the other one, so what a page lacks stays.
      `INSERT INTO division_results (provider, league_ref, season_ref, division_ref, game_ref, home_ref, away_ref, home_score, away_score, local_start, home_name, away_name, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET home_ref = excluded.home_ref, away_ref = excluded.away_ref, home_score = excluded.home_score, away_score = excluded.away_score, local_start = COALESCE(excluded.local_start, local_start), home_name = COALESCE(excluded.home_name, home_name), away_name = COALESCE(excluded.away_name, away_name), fetched_at = excluded.fetched_at`,
      ...key,
      game.gameRef,
      game.homeRef,
      game.awayRef,
      game.homeScore,
      game.awayScore,
      game.localStart ?? null,
      game.homeName ?? null,
      game.awayName ?? null,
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
  return null;
}

const STARTS_READ = "division-starts-read";
/** Results stored before a game's start was kept, whose pages have not been read again. */
export const startsMissing = ({
  kv,
  sql,
}: Pick<Core["storage"], "kv" | "sql">) =>
  kv.get(STARTS_READ) === undefined &&
  // Every server asks this as it starts, also one whose store does not have the table yet.
  [
    "SELECT 1 FROM sqlite_master WHERE name='division_results'",
    "SELECT 1 FROM division_results WHERE local_start IS NULL LIMIT 1",
  ].every((query) => sql.exec(query).toArray().length > 0);

/** Reads the results pages whose games lack a start once more. Outside the week's read, which keeps its day. */
function planStarts(
  p: Planner,
  season: DivisionSeason,
  teamId: string,
  resultsOf: (leagueTeamRef: string) => JobSpec,
) {
  for (const { divisionRef, team } of p.sql
    .exec<{ divisionRef: string; team: string }>(
      `SELECT DISTINCT s.division_ref AS divisionRef, s.league_team_ref AS team
         FROM (SELECT DISTINCT provider, league_ref, season_ref, division_ref, league_team_ref FROM division_skaters) s
         JOIN division_results r USING (provider, league_ref, season_ref, division_ref)
         WHERE provider = ? AND league_ref = ? AND season_ref = ? AND r.local_start IS NULL
           AND s.league_team_ref IN (r.home_ref, r.away_ref)`,
      season.provider,
      season.leagueRef,
      season.seasonRef,
    )
    .toArray()) {
    const spec = resultsOf(team);
    const payload: JobPayload = {
      ...season,
      leagueTeamRef: team,
      ...spec.payload,
      divisionRef,
      next: true,
    };
    p.add(
      { team_id: teamId },
      jobId("division-stats", divisionJobKey(payload), "starts", spec.part),
      "division-stats",
      p.now,
      spec.cls,
      payload,
    );
  }
}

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
    const resolve = resolver(p, source);
    let used = roots();
    for (const division of targets) {
      const [job] = resolve({
        kind: "division",
        link: { teamId: season.team_id, ...ref, leagueTeamRef: "" },
        divisionRef: division,
        week,
      });
      if (job?.spec.kind !== "division-stats") continue;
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
    if (source.divisionResults && startsMissing(core.storage))
      planStarts(p, ref, season.team_id, source.divisionResults);
  }
  // Once, whatever the pages bring: the weekly read has the start of every later game.
  if (core.storage.kv.get(STARTS_READ) === undefined)
    core.storage.kv.put(STARTS_READ, now);
}
