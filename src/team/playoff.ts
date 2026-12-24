import { ordinal } from "../copy";
import type { Core } from "../core/module";
import { textEmoji } from "../emojis";
import { localDate } from "../local-time";
import { namesOf, numbersOf } from "../people/facts";
import { DEFAULT_TIMEZONE } from "../zones";
import { raiseAlert, resolveAlert } from "./alerts";
import { plural } from "./league/upload-team";
import { resolvedValue, rulesAt } from "./rules/resolve";
import { findSeason, type SeasonRow, seasonName } from "./season";
import { playoffGames } from "./stats";

type Sql = Pick<SqlStorage, "exec">;
type Range = { min: number; max: number };

const key = (row: SeasonRow) =>
  `${row.provider}:${row.league_ref}:${row.season_ref}`;

/** The values a season's rulebooks give: each null while no rulebook is enabled for it or the league has not set it. */
const seasonDate = (row: SeasonRow, now: number, zone = DEFAULT_TIMEZONE) =>
  localDate(row.archived_at ?? now, zone);
function rules(sql: Sql, row: SeasonRow, teamId: string, date: string) {
  const sets = rulesAt(sql, { teamId, date, season: key(row) });
  return {
    sets,
    skaters: resolvedValue<Range>(sets, "roster_skaters"),
    goalies: resolvedValue<Range>(sets, "roster_goalies"),
    risk: resolvedValue<{ forfeits: number }>(sets, "forfeit_playoff_risk")
      ?.forfeits,
    playoff: resolvedValue<{ fallWinter: number; summer: number }>(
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
export const forfeitsOf = (
  sql: Sql,
  row: Pick<SeasonRow, "provider" | "league_ref" | "season_ref">,
  teamId: string,
) =>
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

/** The season type, the playoff minimum it brings (null while unset) and the regular season whose games count. */
function countedSeason(
  sql: Sql,
  row: SeasonRow,
  playoff: { fallWinter: number; summer: number } | null,
) {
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
  return {
    seasonType,
    minimum,
    counted: { ...row, season_ref: type?.regular_ref ?? row.season_ref },
  };
}

/**
 * What the Season page shows for the playoffs (design 18.8), per linked team: forfeits against the rulebook's limit,
 * the league roster against its size, and each player's regular-season games against the minimum. Null while no rulebook
 * is enabled for the season; a number the rulebook or the season type leaves unset is null.
 */
export function playoffView(
  sql: Sql,
  row: SeasonRow,
  now = Math.floor(Date.now() / 1000),
  zone = DEFAULT_TIMEZONE,
) {
  const date = seasonDate(row, now, zone);
  const { seasonType, counted } = countedSeason(sql, row, null);
  const teams = linkedTeams(sql, row).flatMap((team) => {
    const { sets, risk, skaters, goalies, playoff } = rules(
      sql,
      row,
      team.team_id,
      date,
    );
    if (!sets.active) return [];
    const minimum =
      !playoff || !seasonType
        ? null
        : seasonType === "summer"
          ? playoff.summer
          : playoff.fallWinter;
    const roster = rosterCounts(sql, row, team.league_team_ref);
    const exempt = new Map(
      sql
        .exec<{ person_id: string; noted_by: string }>(
          "SELECT person_id, noted_by FROM playoff_exemptions WHERE team_id = ? AND season_ref = ?",
          team.team_id,
          counted.season_ref,
        )
        .toArray()
        .map((e) => [e.person_id, e.noted_by]),
    );
    const people = sql
      .exec<{ id: string }>(
        `SELECT DISTINCT p.id FROM people p
           WHERE p.id IN (SELECT person_id FROM attendance a JOIN games g ON g.id = a.game_id WHERE g.team_id = ? AND g.provider = ? AND g.league_ref = ? AND g.season_ref = ?)
              OR p.id IN (SELECT pl.person_id FROM player_league_links pl JOIN game_player_stats s ON s.provider = pl.provider AND s.league_ref = pl.league_ref AND s.player_ref = pl.player_ref
                          JOIN games g ON g.provider = s.provider AND g.league_ref = s.league_ref AND g.game_ref = s.game_ref
                          WHERE g.team_id = ? AND g.season_ref = ? AND pl.conflict IS NULL)`,
        team.team_id,
        counted.provider,
        counted.league_ref,
        counted.season_ref,
        team.team_id,
        counted.season_ref,
      )
      .toArray();
    const numbers = numbersOf(
      sql,
      people.map((person) => person.id),
      team.team_id,
    );
    const names = namesOf(sql, [
      ...people.map((person) => person.id),
      ...exempt.values(),
    ]);
    const named = (id: string) => names.get(id) ?? "Player";
    people.sort((a, b) => named(a.id).localeCompare(named(b.id)));
    return [
      {
        minimumGames: minimum,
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
            name: named(person.id),
            number: numbers.get(person.id) ?? "",
            skaterGames: games.skater,
            goalieGames: games.goalie,
            fromRollCall: games.fromRollCall,
            exempt: exempt.has(person.id) ? (names.get(by ?? "") ?? "") : null,
            short:
              minimum === null || exempt.has(person.id)
                ? null
                : games.skater < minimum,
          };
        }),
      },
    ];
  });
  if (!teams.length) return null;
  const first = teams[0]?.minimumGames ?? null;
  return {
    seasonType,
    countedSeason: counted.season_ref,
    minimumGames: teams.every((t) => t.minimumGames === first) ? first : null,
    teams,
  };
}

/** Each team's latest started season that is not archived, with the team's link into it. */
function currentSeasons(sql: Sql) {
  const seen = new Set<string>();
  const out: { row: SeasonRow; link: Link }[] = [];
  for (const found of sql
    .exec<SeasonRow & Omit<Link, "name"> & { team_name: string }>(
      `SELECT s.provider, s.league_ref, s.season_ref, s.name, s.source_name, s.state, s.started_at, s.started_by, s.first_game_at,
         s.last_game_at, s.discovered_at, s.archived_at, l.team_id, l.league_team_ref, t.name AS team_name
       FROM league_seasons s
       JOIN team_league_links l ON l.provider = s.provider AND l.league_ref = s.league_ref AND l.season_ref = s.season_ref AND l.conflict IS NULL
       JOIN teams t ON t.id = l.team_id AND t.archived_at IS NULL
       WHERE s.started_at IS NOT NULL AND s.state != 'archived' AND s.removed_at IS NULL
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

const KINDS = ["roster-size", "forfeits"] as const;

export function endSeasonAlerts(core: Core, teamId: string, now: number) {
  if (
    !currentSeasons(core.storage.sql).some(
      ({ link }) => link.team_id === teamId,
    )
  )
    endAlerts(core, teamId, now);
}

/** Ends every open alert of the two kinds for a team. */
function endAlerts(
  core: Core,
  teamId: string,
  now: number,
  kinds: readonly string[] = KINDS,
) {
  for (const alert of core.storage.sql
    .exec<{ id: string }>(
      `SELECT id FROM ca_alerts WHERE team_id = ? AND resolved_at IS NULL AND kind IN (${kinds.map(() => "?").join(",")})`,
      teamId,
      ...kinds,
    )
    .toArray())
    resolveAlert(core, alert.id, now);
}

/**
 * Raises the roster-size and forfeits alerts (design 18.8) for the teams in started seasons (one team when given), and
 * ends an alert whose cause is gone or whose rulebook is no longer enabled. Every number comes from the season's
 * rulebook. A roster alert is one per stretch out of range: it updates while open, and a new one comes only after the
 * roster was back in range. Safe to run on every sync and tick.
 */
export function playoffAlerts(core: Core, now: number, onlyTeam?: string) {
  const sql = core.storage.sql;
  for (const { row, link } of currentSeasons(sql)) {
    if (onlyTeam && link.team_id !== onlyTeam) continue;
    const { sets, skaters, goalies, risk } = rules(
      sql,
      row,
      link.team_id,
      seasonDate(
        row,
        now,
        core.storage.kv.get<{ timeZone: string }>("settings")?.timeZone,
      ),
    );
    if (!sets.active) {
      endAlerts(core, link.team_id, now);
      continue;
    }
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
        title: roster.goalies
          ? "Too few goalies on the roster"
          : "No goalie on the roster",
        line: `${roster.goalies ? plural(roster.goalies, "goalie") : "No goalie"} · need ${goalies.min}`,
      });
    const stretch = `playoff-roster:${link.team_id}`;
    const state = core.storage.kv.get<{ episode: number; out: boolean }>(
      stretch,
    ) ?? {
      episode: 0,
      out: false,
    };
    const first = problems[0];
    if (first) {
      if (!state.out) {
        state.episode += 1;
        state.out = true;
        core.storage.kv.put(stretch, state);
      }
      const citation = sets.claim("roster_skaters")?.source;
      raiseAlert(core, {
        kind: "roster-size",
        teamId: link.team_id,
        key: `roster:${state.episode}`,
        title: first.title,
        lines: [
          ...problems.map((p) => `${textEmoji("league")} ${p.line}`),
          ...(citation ? [`${textEmoji("rules")} ${citation}`] : []),
        ],
        mention: false,
        now,
      });
    } else {
      if (state.out) core.storage.kv.put(stretch, { ...state, out: false });
      endAlerts(core, link.team_id, now, ["roster-size"]);
    }
    // The alert comes one forfeit before the one the rulebook says may remove the team, and ends when the count falls back.
    const forfeits = forfeitsOf(sql, row, link.team_id);
    if (risk && risk > 1 && forfeits >= risk - 1)
      raiseAlert(core, {
        kind: "forfeits",
        teamId: link.team_id,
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
    else endAlerts(core, link.team_id, now, ["forfeits"]);
  }
}

/**
 * What a player sheet says about the playoff minimum (design 10.6): per player of the team's current season, the games
 * counted against the minimum while the player is short of it, or that the player is exempt. Null while no rulebook
 * gives the season a minimum; a player who has met it is not listed, and a player with an exemption is listed as such
 * whatever the count. It reads the same counts and exemptions as the Season page's `playoffView`.
 */
export function playoffCounters(
  sql: Sql,
  teamId: string,
  personIds: string[],
  date?: string,
  season?: string | null,
) {
  const row = season
    ? findSeason(sql, season)
    : currentSeasons(sql).find((s) => s.link.team_id === teamId)?.row;
  if (
    !row ||
    (season && !linkedTeams(sql, row).some((team) => team.team_id === teamId))
  )
    return null;
  const { sets, playoff } = rules(
    sql,
    row,
    teamId,
    date ?? seasonDate(row, Math.floor(Date.now() / 1000)),
  );
  if (!sets.active) return null;
  const { minimum, counted } = countedSeason(sql, row, playoff);
  if (minimum === null) return null;
  const exempt = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM playoff_exemptions WHERE team_id = ? AND season_ref = ?",
        teamId,
        counted.season_ref,
      )
      .toArray()
      .map((e) => e.person_id),
  );
  const counters = new Map<
    string,
    { games: number; minimum: number } | "exempt"
  >();
  for (const personId of personIds) {
    if (exempt.has(personId)) {
      counters.set(personId, "exempt");
      continue;
    }
    const games = playoffGames(sql, personId, teamId, counted).skater;
    if (games < minimum) counters.set(personId, { games, minimum });
  }
  return counters;
}
