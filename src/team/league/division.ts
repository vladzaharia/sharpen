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
 */

/** Below this many skater-games a division is thin: the next one up the ladder is read too. Full weight under 300, none by 1,200. */
export const DIVISION_THIN = 1200;
/** Steps up the ladder at most: a second only when the nearer is itself thin. */
const MAX_STEPS = 2;
/** A division is read at most once in this long, and new divisions are begun at most this many a league day. */
const READ_EVERY = 7 * DAY_S;
const ROOTS_PER_DAY = 4;

type Sql = Core["storage"]["sql"];

/** Skater-games stored for a division. Plain games played: no recency or opponent weight yet. */
export function divisionWeight(
  sql: Sql,
  season: { provider: string; leagueRef: string; seasonRef: string },
  divisionRef: string,
): number {
  return sql
    .exec<{ n: number }>(
      "SELECT COALESCE(SUM(games), 0) AS n FROM division_skaters WHERE provider = ? AND league_ref = ? AND season_ref = ? AND division_ref = ?",
      season.provider,
      season.leagueRef,
      season.seasonRef,
      divisionRef,
    )
    .one().n;
}

/**
 * Stores one page of a division read inside the job's transaction. A listed team's rows are replaced whole; results are
 * kept by game. Returns why the page cannot be stored, or null.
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
  const key = [
    payload.provider,
    payload.leagueRef,
    payload.seasonRef,
    divisionRef,
  ];
  const teams = new Set(record.skaterTeams ?? []);
  for (const row of record.skaters ?? [])
    if (!teams.has(row.leagueTeamRef)) return "skater row of an unlisted team";
  for (const team of teams)
    sql.exec(
      "DELETE FROM division_skaters WHERE provider = ? AND league_ref = ? AND season_ref = ? AND division_ref = ? AND league_team_ref = ?",
      ...key,
      team,
    );
  for (const row of record.skaters ?? [])
    sql.exec(
      "INSERT OR REPLACE INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, games, goals, assists, points, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ...key,
      row.leagueTeamRef,
      row.playerRef,
      row.games,
      row.goals,
      row.assists,
      row.goals + row.assists,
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
  sql.exec(
    "INSERT OR REPLACE INTO division_reads (provider, league_ref, season_ref, division_ref, fetched_at) VALUES (?, ?, ?, ?, ?)",
    ...key,
    now,
  );
  return null;
}

/** The Monday of a league date, as `YYYY-MM-DD`. */
const mondayOf = (date: string) => {
  const day = Temporal.PlainDate.from(date);
  return day.subtract({ days: day.dayOfWeek - 1 }).toString();
};

/**
 * Plans the weekly division read, per season of a source that offers it: the divisions this server's teams play in, then
 * one step up the ladder while a division is thin (a second only when the nearer is thin too). A division is read once a
 * week: a job's id names the week, and a read in the last seven days or still under way plans nothing. A page robots.txt
 * bars is planned all the same, so the send is skipped with its reason; it is not asked for again until next week.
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
         WHERE ${activeWhere(core.env)} AND l.sync = 'auto' GROUP BY l.provider, l.league_ref, l.season_ref`,
    )
    .toArray()) {
    const source = leagueSource(season.provider);
    if (!source?.divisionStats) continue;
    const ref = {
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
    const known = divisionsOf(false);
    const readAt = (division: string) =>
      sql
        .exec<{ at: number }>(
          "SELECT fetched_at AS at FROM division_reads WHERE provider = ? AND league_ref = ? AND season_ref = ? AND division_ref = ?",
          season.provider,
          season.league_ref,
          season.season_ref,
          division,
        )
        .toArray()[0]?.at;
    const key = (division: string) =>
      `${season.provider}:${season.league_ref}:${season.season_ref}:${division}`;
    const running = (division: string) =>
      sql
        .exec(
          "SELECT 1 FROM league_jobs WHERE kind = 'division-stats' AND state IN ('due','waiting') AND id GLOB ? LIMIT 1",
          `division-stats:${key(division)}:*`,
        )
        .toArray().length > 0;
    /** Read and nothing of it still on its way: its stored rows say how thin it is. */
    const settled = (division: string) =>
      readAt(division) !== undefined && !running(division);
    const thin = (division: string) =>
      divisionWeight(sql, ref, division) < DIVISION_THIN;
    const targets = new Set(own);
    for (const division of own) {
      const ladder = source.divisionLadder?.(division, known) ?? [];
      const at = ladder.indexOf(division);
      if (at < 0) continue;
      const dir = at > 0 ? -1 : 1;
      let from = division;
      for (let step = 1; step <= MAX_STEPS; step++) {
        const next = ladder[at + dir * step];
        if (!next || !settled(from) || !thin(from)) break;
        targets.add(next);
        from = next;
      }
    }
    const zone = teamZone(sql, season.team_id, season.provider);
    const week = `w${mondayOf(leagueDate(now, zone))}`;
    const roots = () =>
      sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM league_jobs WHERE kind = 'division-stats' AND id GLOB 'division-stats:*:w????-??-??' AND updated_at >= ?",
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
      if (!job) continue;
      const id = jobId(job.spec.kind, job.spec.key, week);
      const last = readAt(division);
      if (last !== undefined && now - last < READ_EVERY) continue;
      p.wanted.add(id);
      if (running(division) || p.stateOf(id) !== "") continue;
      if (used >= ROOTS_PER_DAY) continue;
      used++;
      p.add(
        { team_id: season.team_id },
        id,
        job.spec.kind,
        now,
        job.spec.cls,
        job.payload,
      );
    }
  }
}
