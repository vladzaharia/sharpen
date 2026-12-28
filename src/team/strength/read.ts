// The model over the stored division read. Worked out when asked: nothing is kept.
import type { Core } from "../../core/module";
import type { DivisionSeason } from "../league/division";
import {
  divisionResults,
  visibleDivisionPlayer,
} from "../league/division-rows";
import { examine, figures, strengths, totals } from "./model";

type Sql = Core["storage"]["sql"];

/** Skater totals and results of one read lie closer together than this; reads are a week apart. */
const SAME_READ = 3.5 * 24 * 3600;
/** Under this share of a team's goals among its visible skaters, people were left out and minutes are not whole. */
const WHOLE = 0.9;

/** The exam of a league season, over every division read of it. */
export function examineSeason(sql: Sql, season: DivisionSeason) {
  return examine(
    sql
      .exec<{ division_ref: string }>(
        "SELECT DISTINCT division_ref FROM division_results WHERE provider = ? AND league_ref = ? AND season_ref = ? ORDER BY division_ref",
        season.provider,
        season.leagueRef,
        season.seasonRef,
      )
      .toArray()
      .map((row) => divisionResults(sql, season, row.division_ref)),
  );
}

/** Every team of a division, rated. Nothing about strength is said unless `speaking`. */
export function teamStrength(
  sql: Sql,
  season: DivisionSeason,
  division: string,
) {
  const exam = examineSeason(sql, season);
  return {
    speaking: exam.speaking,
    teams: strengths(divisionResults(sql, season, division)),
  };
}

/** The figures of every team of a division; one that failed its exam is told of nobody. */
export function divisionFigures(
  sql: Sql,
  season: DivisionSeason,
  division: string,
) {
  const teams = totals(divisionResults(sql, season, division));
  const key = [
    season.provider,
    season.leagueRef,
    season.seasonRef,
    division,
  ] as const;
  const where =
    "provider = ? AND league_ref = ? AND season_ref = ? AND division_ref = ?";
  const read = new Map(
    sql
      .exec<{ team: string; at: number }>(
        `SELECT team, MAX(fetched_at) AS at FROM (
           SELECT home_ref AS team, fetched_at FROM division_results WHERE ${where}
           UNION ALL SELECT away_ref, fetched_at FROM division_results WHERE ${where}) GROUP BY team`,
        ...key,
        ...key,
      )
      .toArray()
      .map((row) => [row.team, row.at]),
  );
  for (const row of sql
    .exec<{ team: string; pim: number; goals: number; at: number }>(
      `SELECT league_team_ref AS team, SUM(pim) AS pim, SUM(goals) AS goals, MIN(fetched_at) AS at FROM division_skaters WHERE ${where} AND ${visibleDivisionPlayer("division_skaters")} GROUP BY league_team_ref`,
      ...key,
    )
    .toArray()) {
    const team = teams.get(row.team);
    if (
      team &&
      Math.abs((read.get(row.team) ?? 0) - row.at) < SAME_READ &&
      row.goals >= WHOLE * team.goalsFor
    )
      team.minutes = row.pim;
  }
  const out = figures([...teams.values()]);
  const exam = examineSeason(sql, season);
  for (const team of out.values()) {
    if (exam.goalsFor.silenced) team.goalsFor.told = null;
    if (exam.goalsAgainst.silenced) team.goalsAgainst.told = null;
  }
  return out;
}

/** One line after each division read, without names. */
export function logStrength(sql: Sql, season: DivisionSeason) {
  const { counted, miss, plainMiss, speaking } = examineSeason(sql, season);
  console.log(
    JSON.stringify({
      event: "team_strength_checked",
      games: counted,
      miss,
      plainMiss,
      speaking,
    }),
  );
}
