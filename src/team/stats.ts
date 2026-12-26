import { spellingsOf } from "../people/facts";
import { leaguePrint } from "./league/hidden";
import { teamMembership } from "./league/matching";
import { sheetRowOf } from "./league/sheet-key";
import { countedLines, nightAssists } from "./night-goals";
import { effectiveRank, type RankRoles } from "./ranks";
import { type Reliability, reliability, seasonClause } from "./reliability";

type Sql = Pick<SqlStorage, "exec">;

export type StatOptions = { teamId?: string; seasonId?: string };

export type StatLine = {
  games: number;
  goals: number;
  assists: number;
  points: number;
  pim: number;
  goalieGames: number;
  saves: number;
  shotsAgainst: number;
  goalsAgainst: number;
  /** ".918", or null without shots. */
  savePct: string | null;
  shutouts: number;
};

export type TeamStats = {
  teamId: string;
  teamName: string;
  line: Omit<StatLine, "pim"> & { pim?: number };
  reliability?: Reliability;
};

export type PlayerStats = { personId: string; teams: TeamStats[] };

export type GameStats = {
  goalies: {
    personId: string | null;
    name: string;
    saves: number;
    savePct: string | null;
  }[];
  skaters: {
    personId: string | null;
    name: string;
    g: number;
    a: number;
    p: number;
    pim?: number;
  }[];
};

export type Leaders = {
  points: {
    personId: string;
    name: string;
    games: number;
    goals: number;
    assists: number;
    points: number;
    /** Newest games in a row with a point; only from three. */
    streak?: number;
  }[];
  goalies: {
    personId: string;
    name: string;
    games: number;
    saves: number;
    savePct: string | null;
    shutouts: number;
  }[];
};

export type LastGame = {
  gameId: string;
  teamId: string;
  startsAt: number;
  opponent: string;
  goalie: boolean;
  goals: number;
  assists: number;
  points: number;
  saves: number;
  goalsAgainst: number;
};

export type GameLine = {
  goalie: boolean;
  goals: number;
  assists: number;
  points: number;
  pim: number;
  saves: number;
  goalsAgainst: number;
};

/** The one formatter for save percentage on every surface. */
export function savePct(saves: number, shots: number): string | null {
  if (shots <= 0) return null;
  return (saves / shots).toFixed(3).replace(/^0/, "");
}

/** A goalie line is one with shots faced or time on ice; any other goalie line is a skater's. */
const IN_GOAL =
  "(gps.goalie = 1 AND (COALESCE(gps.shots_against, 0) > 0 OR COALESCE(gps.minutes, '') GLOB '*[1-9]*'))";

/**
 * Lines of our team's games, one per player and game: the sheet's league key
 * joined to the game, and the line's league team joined to the team's link for
 * that game's season. A sub who dressed is on the lines like anyone. Only a
 * started season counts. An unlinked line has a null person.
 */
const linesFrom = (source: string) => `
  FROM ${source} gps
  JOIN games g ON ${sheetRowOf("gps", "g")} AND NOT (g.archived_at IS NOT NULL AND g.game_ref LIKE 'upload:%')
  JOIN (SELECT team_id, provider, league_ref, season_ref, league_team_ref FROM team_league_links
        UNION ALL SELECT id, NULL, NULL, NULL, id FROM teams) l
    ON l.team_id = g.team_id AND l.provider IS g.provider AND l.league_ref IS g.league_ref
    AND l.season_ref IS g.season_ref AND l.league_team_ref = gps.league_team_ref
  JOIN (SELECT provider, league_ref, season_ref FROM league_seasons WHERE started_at IS NOT NULL
        UNION ALL SELECT NULL, NULL, NULL) ls
    ON ls.provider IS g.provider AND ls.league_ref IS g.league_ref AND ls.season_ref IS g.season_ref
  LEFT JOIN player_league_links pl ON pl.provider = gps.provider AND pl.league_ref = gps.league_ref
    AND pl.player_ref = gps.player_ref AND pl.conflict IS NULL`;

/** The lines every sum reads: the sheets, and the night's goals where the league has none. */
const linesOf = (sql: Sql) => linesFrom(countedLines(sql));

type LineRow = {
  team_id: string;
  goalie: number;
  in_goal: number;
  goals: number | null;
  assists: number | null;
  pim: number | null;
  saves: number | null;
  shots_against: number | null;
  goals_against: number | null;
  goalies_in_game: number;
};

const empty = (): StatLine => ({
  games: 0,
  goals: 0,
  assists: 0,
  points: 0,
  pim: 0,
  goalieGames: 0,
  saves: 0,
  shotsAgainst: 0,
  goalsAgainst: 0,
  savePct: null,
  shutouts: 0,
});

function addLine(line: StatLine, row: LineRow) {
  if (row.in_goal) {
    line.goalieGames += 1;
    line.saves += row.saves ?? 0;
    line.shotsAgainst += row.shots_against ?? 0;
    line.goalsAgainst += row.goals_against ?? 0;
    if (row.goalies_in_game === 1 && row.goals_against === 0)
      line.shutouts += 1;
  } else line.games += 1;
  line.goals += row.goals ?? 0;
  line.assists += row.assists ?? 0;
  line.points = line.goals + line.assists;
  line.pim += row.pim ?? 0;
  line.savePct = savePct(line.saves, line.shotsAgainst);
}

function rowsOf(sql: Sql, personId: string, options: StatOptions) {
  const [season, seasonArgs] = seasonClause(options.seasonId);
  return sql
    .exec<LineRow>(
      `SELECT g.team_id, gps.goalie, ${IN_GOAL} AS in_goal, gps.goals, gps.assists, gps.pim,
         gps.saves, gps.shots_against, gps.goals_against,
         (SELECT COUNT(*) FROM game_player_stats o WHERE o.provider = gps.provider AND o.league_ref = gps.league_ref
            AND o.game_ref = gps.game_ref AND o.league_team_ref = gps.league_team_ref AND o.goalie = 1
            AND (COALESCE(o.shots_against, 0) > 0 OR COALESCE(o.minutes, '') GLOB '*[1-9]*')) AS goalies_in_game
       ${linesOf(sql)}
       WHERE COALESCE(pl.person_id, gps.person_id) = ?${options.teamId ? " AND g.team_id = ?" : ""}${season}`,
      personId,
      ...(options.teamId ? [options.teamId] : []),
      ...seasonArgs,
    )
    .toArray();
}

/** A person's own line over the filter, penalty minutes included. */
export function myStats(
  sql: Sql,
  personId: string,
  options: StatOptions = {},
): StatLine {
  const line = empty();
  for (const row of rowsOf(sql, personId, options)) addLine(line, row);
  return line;
}

/**
 * One line per team. Penalty minutes and reliability only for the person and
 * for the Captains and Alternates of that team.
 */
export function playerStats(
  sql: Sql,
  viewerId: string,
  personId: string,
  options: StatOptions,
  roles: RankRoles,
): PlayerStats {
  const byTeam = new Map<string, StatLine>();
  for (const row of rowsOf(sql, personId, options)) {
    const line = byTeam.get(row.team_id) ?? empty();
    addLine(line, row);
    byTeam.set(row.team_id, line);
  }
  for (const { id } of sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray())
    if (
      !byTeam.has(id) &&
      (!options.teamId || options.teamId === id) &&
      teamMembership(sql as SqlStorage, id).some(
        (m) => m.personId === personId && (m.discord || m.league || m.manual),
      )
    )
      byTeam.set(id, empty());
  const teams: TeamStats[] = [];
  for (const [teamId, line] of byTeam) {
    const name = sql
      .exec<{ name: string }>("SELECT name FROM teams WHERE id = ?", teamId)
      .toArray()[0]?.name;
    const rank = effectiveRank(sql, roles, viewerId, teamId);
    const sees =
      viewerId === personId || rank === "captain" || rank === "alternate";
    const { pim, ...rest } = line;
    teams.push({
      teamId,
      teamName: name ?? "",
      line: sees ? { ...rest, pim } : rest,
      ...(sees
        ? { reliability: reliability(sql, personId, teamId, options.seasonId) }
        : {}),
    });
  }
  return { personId, teams };
}

type SheetRow = {
  provider: string;
  league_ref: string;
  player_ref: string;
  person_id: string | null;
  name: string;
  in_goal: number;
  goals: number | null;
  assists: number | null;
  pim: number | null;
  saves: number | null;
  shots_against: number | null;
};

/** A linked line says the person's name in place of the sheet's, in one read for all of them. */
function personNamed<T extends { person_id: string | null; name: string }>(
  sql: Sql,
  rows: T[],
) {
  const known = spellingsOf(
    sql,
    rows.flatMap((row) => row.person_id ?? []),
  );
  for (const row of rows)
    row.name = known.get(row.person_id ?? "")?.[0] ?? row.name;
  return rows;
}

/** The sheet's own names, as far as they may be shown. */
function published(sql: Sql, rows: SheetRow[]) {
  const print = leaguePrint(sql);
  for (const row of rows)
    row.name = print(
      row.provider,
      row.league_ref,
      row.player_ref,
      row.name,
    ).name;
}

/** Our side of one game's sheet. Penalty minutes come back for everyone with `pim`, and for `ownPim` (a person) on their own line only. A name on the sheet with no linked person comes back with a null person. */
export function gameStats(
  sql: Sql,
  gameId: string,
  options: { pim?: boolean; ownPim?: string } = {},
): GameStats {
  const rows = sql
    .exec<SheetRow>(
      `SELECT COALESCE(pl.person_id, gps.person_id) AS person_id, gps.sheet_name AS name, gps.provider, gps.league_ref, gps.player_ref, ${IN_GOAL} AS in_goal,
         gps.goals, gps.assists, gps.pim, gps.saves, gps.shots_against
       ${linesOf(sql)}
       WHERE g.id = ?
       ORDER BY COALESCE(gps.goals, 0) + COALESCE(gps.assists, 0) DESC, gps.sheet_name`,
      gameId,
    )
    .toArray();
  published(sql, rows);
  personNamed(sql, rows);
  const stats: GameStats = { goalies: [], skaters: [] };
  for (const row of rows) {
    if (row.in_goal)
      stats.goalies.push({
        personId: row.person_id,
        name: row.name,
        saves: row.saves ?? 0,
        savePct: savePct(row.saves ?? 0, row.shots_against ?? 0),
      });
    else {
      const g = row.goals ?? 0;
      const a = row.assists ?? 0;
      stats.skaters.push({
        personId: row.person_id,
        name: row.name,
        g,
        a,
        p: g + a,
        ...(options.pim || (options.ownPim && row.person_id === options.ownPim)
          ? { pim: row.pim ?? 0 }
          : {}),
      });
    }
  }
  return stats;
}

/** The season a team's newest game belongs to, as stats read it ("provider:league:season"). */
export function currentSeason(sql: Sql, teamId: string): string {
  const row = sql
    .exec<{ provider: string; league_ref: string; season_ref: string }>(
      "SELECT provider, league_ref, season_ref FROM games WHERE team_id = ? AND provider IS NOT NULL AND league_ref IS NOT NULL AND season_ref IS NOT NULL ORDER BY starts_at DESC LIMIT 1",
      teamId,
    )
    .toArray()[0];
  return row ? `${row.provider}:${row.league_ref}:${row.season_ref}` : "";
}

/** Games, goals and assists by team and linked person, in each team's season ('' is every season). */
export function personLines(sql: Sql, seasons: [string, string][]) {
  return sql
    .exec<{
      team_id: string;
      person_id: string;
      games: number;
      goals: number;
      assists: number;
    }>(
      `SELECT g.team_id, COALESCE(pl.person_id, gps.person_id) AS person_id, COUNT(*) AS games,
         COALESCE(SUM(gps.goals), 0) AS goals, COALESCE(SUM(gps.assists), 0) AS assists
       ${linesOf(sql)}
       JOIN (SELECT json_extract(value, '$[0]') AS team_id, json_extract(value, '$[1]') AS season FROM json_each(?)) s
         ON s.team_id = g.team_id AND (s.season = '' OR g.provider || ':' || g.league_ref || ':' || g.season_ref = s.season)
       WHERE COALESCE(pl.person_id, gps.person_id) IS NOT NULL
       GROUP BY g.team_id, COALESCE(pl.person_id, gps.person_id)`,
      JSON.stringify(seasons),
    )
    .toArray();
}

/** Team leaders in a season: points, then goalies. Linked people only, no penalty minutes. */
export function leaders(sql: Sql, teamId: string, seasonId: string): Leaders {
  const [season, seasonArgs] = seasonClause(seasonId);
  const rows = sql
    .exec<
      SheetRow & {
        person_id: string;
        game_ref: string;
        goals_against: number | null;
        goalies_in_game: number;
        starts_at: number;
      }
    >(
      `SELECT COALESCE(pl.person_id, gps.person_id) AS person_id, gps.sheet_name AS name, gps.provider, gps.league_ref, gps.player_ref, ${IN_GOAL} AS in_goal,
         gps.goals, gps.assists, gps.pim, gps.saves, gps.shots_against, gps.game_ref, gps.goals_against, g.starts_at,
         (SELECT COUNT(*) FROM game_player_stats o WHERE o.provider = gps.provider AND o.league_ref = gps.league_ref
            AND o.game_ref = gps.game_ref AND o.league_team_ref = gps.league_team_ref AND o.goalie = 1
            AND (COALESCE(o.shots_against, 0) > 0 OR COALESCE(o.minutes, '') GLOB '*[1-9]*')) AS goalies_in_game
       ${linesOf(sql)}
       WHERE g.team_id = ? AND COALESCE(pl.person_id, gps.person_id) IS NOT NULL${season}
       ORDER BY g.starts_at DESC, g.id`,
      teamId,
      ...seasonArgs,
    )
    .toArray();
  published(sql, rows);
  personNamed(sql, rows);
  const skaters = new Map<string, Leaders["points"][number]>();
  const goalies = new Map<
    string,
    { row: Leaders["goalies"][number]; shots: number }
  >();
  // Newest first: a run counts until the first game without a point.
  const runs = new Map<string, number>();
  const ended = new Set<string>();
  for (const row of rows) {
    if (!row.in_goal && !ended.has(row.person_id)) {
      if ((row.goals ?? 0) + (row.assists ?? 0) > 0)
        runs.set(row.person_id, (runs.get(row.person_id) ?? 0) + 1);
      else ended.add(row.person_id);
    }
    if (row.in_goal) {
      const held = goalies.get(row.person_id) ?? {
        row: {
          personId: row.person_id,
          name: row.name,
          games: 0,
          saves: 0,
          savePct: null,
          shutouts: 0,
        },
        shots: 0,
      };
      held.row.games += 1;
      if (row.goalies_in_game === 1 && row.goals_against === 0)
        held.row.shutouts += 1;
      held.row.saves += row.saves ?? 0;
      held.shots += row.shots_against ?? 0;
      held.row.savePct = savePct(held.row.saves, held.shots);
      goalies.set(row.person_id, held);
    } else {
      const held = skaters.get(row.person_id) ?? {
        personId: row.person_id,
        name: row.name,
        games: 0,
        goals: 0,
        assists: 0,
        points: 0,
      };
      held.games += 1;
      held.goals += row.goals ?? 0;
      held.assists += row.assists ?? 0;
      held.points = held.goals + held.assists;
      skaters.set(row.person_id, held);
    }
  }
  return {
    points: [...skaters.values()]
      .map((line) => {
        const streak = runs.get(line.personId) ?? 0;
        return streak > 2 ? { ...line, streak } : line;
      })
      .sort(
        (a, b) =>
          b.points - a.points ||
          b.goals - a.goals ||
          a.name.localeCompare(b.name),
      ),
    goalies: [...goalies.values()]
      .map(({ row }) => row)
      .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name)),
  };
}

/** A person's latest games with a sheet line, newest first; no penalty minutes. */
export function lastGames(
  sql: Sql,
  personId: string,
  n = 5,
  teams?: readonly string[],
): LastGame[] {
  return sql
    .exec<{
      id: string;
      team_id: string;
      starts_at: number;
      opponent: string;
      in_goal: number;
      goals: number | null;
      assists: number | null;
      saves: number | null;
      goals_against: number | null;
    }>(
      `SELECT g.id, g.team_id, g.starts_at, g.opponent, ${IN_GOAL} AS in_goal,
         gps.goals, gps.assists, gps.saves, gps.goals_against
       ${linesOf(sql)}
       WHERE COALESCE(pl.person_id, gps.person_id) = ?
       ${teams ? "AND g.team_id IN (SELECT value FROM json_each(?))" : ""}
       ORDER BY g.starts_at DESC, g.id LIMIT ?`,
      personId,
      ...(teams ? [JSON.stringify(teams)] : []),
      n,
    )
    .toArray()
    .map((row) => ({
      gameId: row.id,
      teamId: row.team_id,
      startsAt: row.starts_at,
      opponent: row.opponent,
      goalie: row.in_goal === 1,
      goals: row.goals ?? 0,
      assists: row.assists ?? 0,
      points: (row.goals ?? 0) + (row.assists ?? 0),
      saves: row.saves ?? 0,
      goalsAgainst: row.goals_against ?? 0,
    }));
}

/** A person's own sheet line in each of these games, for the Player app's rows; penalty minutes are theirs. A game without a line is left out. */
export function gameLines(
  sql: Sql,
  personId: string,
  gameIds: readonly string[],
): Map<string, GameLine> {
  const lines = new Map<string, GameLine>();
  if (gameIds.length === 0) return lines;
  for (const row of sql
    .exec<{
      id: string;
      in_goal: number;
      goals: number | null;
      assists: number | null;
      pim: number | null;
      saves: number | null;
      goals_against: number | null;
    }>(
      `SELECT g.id, ${IN_GOAL} AS in_goal, gps.goals, gps.assists, gps.pim, gps.saves, gps.goals_against
       ${linesOf(sql)}
       WHERE COALESCE(pl.person_id, gps.person_id) = ? AND g.id IN (${gameIds.map(() => "?").join(",")})`,
      personId,
      ...gameIds,
    )
    .toArray())
    lines.set(row.id, {
      goalie: row.in_goal === 1,
      goals: row.goals ?? 0,
      assists: row.assists ?? 0,
      points: (row.goals ?? 0) + (row.assists ?? 0),
      pim: row.pim ?? 0,
      saves: row.saves ?? 0,
      goalsAgainst: row.goals_against ?? 0,
    });
  return lines;
}

export type PlayoffGames = {
  skater: number;
  goalie: number;
  /** Games counted from roll call because no sheet covers them. */
  fromRollCall: number;
};

type CountedSeason = {
  provider: string;
  league_ref: string;
  season_ref: string;
};

/**
 * The regular-season games a person played for a team (design 18.8), skater and goalie apart. A game counts from the
 * league's sheet or an uploaded one; with no sheet for the team's side, from roll call (Here or Late), a goalie when
 * the lineup slot is a goalie's. Forfeits, playoff games and games not final do not count. Every record of a merged
 * person is the person's.
 */
export function playoffGames(
  sql: Sql,
  personId: string,
  teamId: string,
  season: CountedSeason,
): PlayoffGames {
  const args = [teamId, season.provider, season.league_ref, season.season_ref];
  const FINAL = `g.team_id = ? AND g.provider = ? AND g.league_ref = ? AND g.season_ref = ? AND g.kind = 'game' AND g.status = 'final'`;
  const counted = new Map<string, { goalie: boolean; roll: boolean }>();
  for (const row of sql
    .exec<{ id: string; in_goal: number }>(
      `SELECT g.id, ${IN_GOAL} AS in_goal ${linesFrom("game_player_stats")} WHERE pl.person_id = ? AND ${FINAL}`,
      personId,
      ...args,
    )
    .toArray())
    counted.set(row.id, { goalie: row.in_goal === 1, roll: false });
  for (const row of sql
    .exec<{ id: string; goalie: number }>(
      `SELECT g.id,
         EXISTS (SELECT 1 FROM active_roster_slots rs WHERE rs.game_id = g.id AND rs.person_id = a.person_id AND rs.position = 'G') AS goalie
       FROM attendance a JOIN games g ON g.id = a.game_id
       JOIN league_seasons ls ON ls.provider = g.provider AND ls.league_ref = g.league_ref AND ls.season_ref = g.season_ref AND ls.started_at IS NOT NULL
       WHERE a.person_id = ? AND a.status IN ('here','late') AND ${FINAL}
         AND NOT EXISTS (
           SELECT 1 FROM game_player_stats s
           JOIN team_league_links l ON l.team_id = g.team_id AND l.provider = g.provider AND l.league_ref = g.league_ref
             AND l.season_ref = g.season_ref AND l.league_team_ref = s.league_team_ref
           WHERE s.provider = g.provider AND s.league_ref = g.league_ref AND s.game_ref = g.game_ref)`,
      personId,
      ...args,
    )
    .toArray())
    if (!counted.has(row.id))
      counted.set(row.id, { goalie: row.goalie === 1, roll: true });
  const lines = [...counted.values()];
  return {
    skater: lines.filter((line) => !line.goalie).length,
    goalie: lines.filter((line) => line.goalie).length,
    fromRollCall: lines.filter((line) => line.roll).length,
  };
}

export type PlayedGame = GameLine & {
  startsAt: number;
  opponent: string;
  shotsAgainst: number;
  /** "provider:league:season", or "" for a game entered by hand. */
  seasonId: string;
  /** The team whose sweater he wore. */
  teamId: string;
  /** Unset until the game has a score. */
  won?: boolean | undefined;
};

/** Who assisted a person's goals, one row per assist, with the goal's season. */
export function goalAssists(sql: Sql, personId: string) {
  return sql
    .exec<{ season: string | null; personId: string }>(
      `WITH refs AS (
         SELECT s.provider, s.league_ref, s.game_ref, s.player_ref,
           COALESCE(pl.person_id, s.person_id) AS person_id
         FROM game_player_stats s
         LEFT JOIN player_league_links pl ON pl.provider = s.provider AND pl.league_ref = s.league_ref
           AND pl.player_ref = s.player_ref AND pl.conflict IS NULL)
       SELECT g.provider || ':' || g.league_ref || ':' || g.season_ref AS season, a.person_id AS personId
       FROM game_goals gg
       JOIN refs me ON me.provider = gg.provider AND me.league_ref = gg.league_ref
         AND me.game_ref = gg.game_ref AND me.player_ref = gg.scorer_ref AND me.person_id = ?
       JOIN refs a ON a.provider = gg.provider AND a.league_ref = gg.league_ref
         AND a.game_ref = gg.game_ref AND a.player_ref IN (gg.assist1_ref, gg.assist2_ref)
         AND a.person_id IS NOT NULL
       JOIN games g ON ${sheetRowOf("gg", "g")} AND NOT (g.archived_at IS NOT NULL AND g.game_ref LIKE 'upload:%')`,
      personId,
    )
    .toArray()
    .concat(nightAssists(sql, personId))
    .map((row) => ({ season: row.season ?? "", personId: row.personId }));
}

/** A person's own games with a sheet line, oldest first, penalty minutes included. */
export function playedGames(sql: Sql, personId: string): PlayedGame[] {
  return sql
    .exec<{
      starts_at: number;
      opponent: string;
      season_id: string | null;
      team_id: string;
      in_goal: number;
      goals: number | null;
      assists: number | null;
      pim: number | null;
      saves: number | null;
      shots_against: number | null;
      goals_against: number | null;
      team_for: number | null;
      team_against: number | null;
    }>(
      `SELECT g.starts_at, g.opponent, g.provider || ':' || g.league_ref || ':' || g.season_ref AS season_id, g.team_id,
         ${IN_GOAL} AS in_goal, gps.goals, gps.assists, gps.pim, gps.saves, gps.shots_against, gps.goals_against,
         g.goals_for AS team_for, g.goals_against AS team_against
       ${linesOf(sql)}
       WHERE COALESCE(pl.person_id, gps.person_id) = ?
       ORDER BY g.starts_at, g.id`,
      personId,
    )
    .toArray()
    .map((row) => ({
      startsAt: row.starts_at,
      opponent: row.opponent,
      seasonId: row.season_id ?? "",
      teamId: row.team_id,
      goalie: row.in_goal === 1,
      goals: row.goals ?? 0,
      assists: row.assists ?? 0,
      points: (row.goals ?? 0) + (row.assists ?? 0),
      pim: row.pim ?? 0,
      saves: row.saves ?? 0,
      shotsAgainst: row.shots_against ?? 0,
      goalsAgainst: row.goals_against ?? 0,
      // Unknown until the game has a score.
      won:
        row.team_for === null || row.team_against === null
          ? undefined
          : row.team_for > row.team_against,
    }));
}
