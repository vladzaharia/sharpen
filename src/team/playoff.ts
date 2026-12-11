import { ordinal } from "../copy";
import type { Core } from "../core/module";
import { textEmoji } from "../emojis";
import { raiseAlert, resolveAlert } from "./alerts";
import { plural } from "./league/upload-team";
import { boundSets, ruleFor, ruleValue } from "./rules/store";
import { type SeasonRow, seasonName } from "./season";
import { playoffGames } from "./stats";

type Sql = Pick<SqlStorage, "exec">;
type Range = { min: number; max: number };

const key = (row: SeasonRow) =>
  `${row.provider}:${row.league_ref}:${row.season_ref}`;

/** The values a season's rulebooks give: each null while no rulebook is enabled for it or the league has not set it. */
function rules(sql: Sql, row: SeasonRow) {
  const sets = boundSets(sql, key(row));
  return {
    sets,
    skaters: ruleValue<Range>(sql, sets, "roster_skaters"),
    goalies: ruleValue<Range>(sql, sets, "roster_goalies"),
    risk: ruleValue<{ forfeits: number }>(sql, sets, "forfeit_playoff_risk")
      ?.forfeits,
    playoff: ruleValue<{ fallWinter: number; summer: number }>(
      sql,
      sets,
      "playoff_minimum_games",
    ),
  };
}

/** The team's players on the season's league roster now, as skaters (a Skater or no position) and goalies; null before the league's roster is read. */
function rosterCounts(sql: Sql, row: SeasonRow, leagueTeamRef: string) {
  const counts = sql
    .exec<{ skaters: number | null; goalies: number | null; n: number }>(
      `SELECT SUM(position != 'G') AS skaters, SUM(position = 'G') AS goalies, COUNT(*) AS n
       FROM league_roster WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ? AND removed_at IS NULL`,
      row.provider,
      row.league_ref,
      row.season_ref,
      leagueTeamRef,
    )
    .one();
  return counts.n
    ? { skaters: counts.skaters ?? 0, goalies: counts.goalies ?? 0 }
    : null;
}

/** The team's forfeit losses in the season (design 18.8). */
const forfeitsOf = (sql: Sql, row: SeasonRow, teamId: string) =>
  sql
    .exec<{ n: number }>(
      `SELECT COUNT(*) AS n FROM games WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ?
         AND kind = 'game' AND status = 'forfeit' AND goals_for < goals_against AND NOT (archived_at IS NOT NULL AND game_ref LIKE 'upload:%')`,
      teamId,
      row.provider,
      row.league_ref,
      row.season_ref,
    )
    .one().n;

type Link = { team_id: string; league_team_ref: string; name: string };
const linkedTeams = (sql: Sql, row: SeasonRow) =>
  sql
    .exec<Link>(
      `SELECT l.team_id, l.league_team_ref, t.name FROM team_league_links l JOIN teams t ON t.id = l.team_id
       WHERE l.provider = ? AND l.league_ref = ? AND l.season_ref = ? AND l.conflict IS NULL AND t.archived_at IS NULL
       ORDER BY t.name COLLATE NOCASE`,
      row.provider,
      row.league_ref,
      row.season_ref,
    )
    .toArray();

/**
 * What the Season page shows for the playoffs (design 18.8), per linked team: forfeits against the rulebook's limit,
 * the league roster against its size, and each player's regular-season games against the minimum. Null while no rulebook
 * is enabled for the season; a number the rulebook or the season type leaves unset is null.
 */
export function playoffView(sql: Sql, row: SeasonRow) {
  const { sets, risk, skaters, goalies, playoff } = rules(sql, row);
  if (!sets.league) return null;
  const type =
    sql
      .exec<{
        season_type: "fw" | "summer" | null;
        regular_ref: string | null;
      }>(
        "SELECT season_type, regular_ref FROM league_seasons WHERE provider = ? AND league_ref = ? AND season_ref = ?",
        row.provider,
        row.league_ref,
        row.season_ref,
      )
      .toArray()[0] ?? null;
  const seasonType = type?.season_type ?? null;
  const minimum =
    playoff && seasonType
      ? seasonType === "summer"
        ? playoff.summer
        : playoff.fallWinter
      : null;
  const counted = { ...row, season_ref: type?.regular_ref ?? row.season_ref };
  return {
    seasonType,
    countedSeason: counted.season_ref,
    minimumGames: minimum,
    teams: linkedTeams(sql, row).map((team) => {
      const roster = rosterCounts(sql, row, team.league_team_ref);
      const exempt = new Map(
        sql
          .exec<{ person_id: string; by: string | null }>(
            `SELECT e.person_id, (SELECT name FROM people WHERE id = e.noted_by) AS by
             FROM playoff_exemptions e WHERE e.team_id = ? AND e.season_ref = ?`,
            team.team_id,
            counted.season_ref,
          )
          .toArray()
          .map((e) => [e.person_id, e.by]),
      );
      const people = sql
        .exec<{ id: string; name: string }>(
          `SELECT DISTINCT p.id, p.name FROM people p
           WHERE p.id IN (SELECT person_id FROM attendance a JOIN games g ON g.id = a.game_id WHERE g.team_id = ? AND g.provider = ? AND g.league_ref = ? AND g.season_ref = ?)
              OR p.id IN (SELECT pl.person_id FROM player_league_links pl JOIN game_player_stats s ON s.provider = pl.provider AND s.league_ref = pl.league_ref AND s.player_ref = pl.player_ref
                          JOIN games g ON g.provider = s.provider AND g.league_ref = s.league_ref AND g.game_ref = s.game_ref
                          WHERE g.team_id = ? AND g.season_ref = ? AND pl.conflict IS NULL)
           ORDER BY p.name COLLATE NOCASE`,
          team.team_id,
          counted.provider,
          counted.league_ref,
          counted.season_ref,
          team.team_id,
          counted.season_ref,
        )
        .toArray();
      return {
        teamId: team.team_id,
        name: team.name,
        forfeits: forfeitsOf(sql, row, team.team_id),
        forfeitRisk: risk ?? null,
        rosterSkaters: roster?.skaters ?? null,
        rosterGoalies: roster?.goalies ?? null,
        skaterLimit: skaters ?? null,
        goalieLimit: goalies ?? null,
        players: people.map((person) => {
          const games = playoffGames(sql, person.id, team.team_id, counted);
          const by = exempt.get(person.id);
          return {
            personId: person.id,
            name: person.name,
            skaterGames: games.skater,
            goalieGames: games.goalie,
            fromRollCall: games.fromRollCall,
            exempt: exempt.has(person.id) ? (by ?? "") : null,
            short:
              minimum === null || exempt.has(person.id)
                ? null
                : games.skater < minimum,
          };
        }),
      };
    }),
  };
}

/** Each team's latest started season that is not archived, with the team's link into it. */
function currentSeasons(sql: Sql) {
  const seen = new Set<string>();
  const out: { row: SeasonRow; link: Link }[] = [];
  for (const found of sql
    .exec<SeasonRow & Omit<Link, "name"> & { team_name: string }>(
      `SELECT s.provider, s.league_ref, s.season_ref, s.name, s.state, s.started_at, s.started_by, s.first_game_at,
         s.last_game_at, s.discovered_at, s.archived_at, l.team_id, l.league_team_ref, t.name AS team_name
       FROM league_seasons s
       JOIN team_league_links l ON l.provider = s.provider AND l.league_ref = s.league_ref AND l.season_ref = s.season_ref AND l.conflict IS NULL
       JOIN teams t ON t.id = l.team_id AND t.archived_at IS NULL
       WHERE s.started_at IS NOT NULL AND s.state != 'archived'
       ORDER BY s.started_at DESC, s.season_ref DESC`,
    )
    .toArray()) {
    if (seen.has(found.team_id)) continue;
    seen.add(found.team_id);
    out.push({
      row: found,
      link: {
        team_id: found.team_id,
        league_team_ref: found.league_team_ref,
        name: found.team_name,
      },
    });
  }
  return out;
}

/**
 * Raises the roster-size and forfeits alerts (design 18.8) for every team in a started season, and ends a roster alert
 * whose cause is gone. Every number comes from the season's rulebook; with none, nothing is raised. A roster alert
 * updates while it is open; a forfeits alert is one per team and season. Safe to run on every sync and tick.
 */
export function playoffAlerts(core: Core, now: number) {
  const sql = core.storage.sql;
  for (const { row, link } of currentSeasons(sql)) {
    const { sets, skaters, goalies, risk } = rules(sql, row);
    if (!sets.league) continue;
    const roster = rosterCounts(sql, row, link.league_team_ref);
    const problems: { title: string; line: string }[] = [];
    if (roster && skaters) {
      if (roster.skaters > skaters.max)
        problems.push({
          title: "Roster over the limit",
          line: `${plural(roster.skaters, "skater")} · limit ${skaters.max}`,
        });
      else if (roster.skaters < skaters.min)
        problems.push({
          title: "Roster under the limit",
          line: `${plural(roster.skaters, "skater")} · need ${skaters.min}`,
        });
    }
    if (roster && goalies && goalies.min > 0 && roster.goalies < goalies.min)
      problems.push({
        title: "No goalie on the roster",
        line: `${roster.goalies ? plural(roster.goalies, "goalie") : "No goalie"} · need ${goalies.min}`,
      });
    const open = sql
      .exec<{ id: string }>(
        "SELECT id FROM ca_alerts WHERE kind = 'roster-size' AND team_id = ? AND resolved_at IS NULL",
        link.team_id,
      )
      .toArray();
    const first = problems[0];
    if (first) {
      const citation = ruleFor(sql, sets, "roster-size")?.citation;
      raiseAlert(core, {
        kind: "roster-size",
        teamId: link.team_id,
        title: first.title,
        lines: [
          ...problems.map((p) => `${textEmoji("league")} ${p.line}`),
          ...(citation ? [`${textEmoji("rules")} ${citation}`] : []),
        ],
        mention: false,
        now,
      });
    } else for (const alert of open) resolveAlert(core, alert.id, now);
    // The alert comes one forfeit before the one the rulebook says may remove the team.
    if (risk && risk > 1) {
      const forfeits = forfeitsOf(sql, row, link.team_id);
      if (forfeits >= risk - 1)
        raiseAlert(core, {
          kind: "forfeits",
          teamId: link.team_id,
          key: `forfeits:${key(row)}`,
          title: `${ordinal(forfeits)} forfeit this season`,
          lines: [
            `${textEmoji("league")} ${seasonName(row)}`,
            `${textEmoji("rules")} ${
              forfeits >= risk
                ? `${plural(forfeits, "forfeit")} may remove the team from the playoffs`
                : `A ${ordinal(risk)} may remove the team from the playoffs`
            }`,
          ],
          mention: false,
          now,
        });
    }
  }
}
