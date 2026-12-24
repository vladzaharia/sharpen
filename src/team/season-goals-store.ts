/**
 * A team's season goals as the server keeps them: which season they are for,
 * the games they are counted from, and the writes that set them.
 */

import { namesOf } from "../people/facts";
import { GamedayRefusal, gamedayTeam } from "./gameday";
import type { BenchCaller, BenchResult } from "./gameday-bench";
import { tableExists } from "./games";
import {
  countGoal,
  GOAL_KINDS,
  type GoalGame,
  type GoalKind,
  isGoalKind,
  isGoalNumber,
} from "./season-goals";

type Sql = Pick<SqlStorage, "exec">;

const MOST_GOALS = 3;

export type GoalRow = {
  team_id: string;
  season: string;
  kind: GoalKind;
  number: number;
  set_by: string;
  set_at: number;
  version: number;
  reached_game: string | null;
  removed_at: number | null;
};

/**
 * The season the team is in, "provider:league:season" from its newest league
 * game, or "" for a team that enters its own games.
 */
export function goalSeason(sql: Sql, teamId: string): string {
  const row = sql
    .exec<{ season: string }>(
      `SELECT g.provider || ':' || g.league_ref || ':' || g.season_ref AS season FROM games g
       WHERE g.team_id = ? AND g.kind IN ('game','playoff')
         AND g.provider IS NOT NULL AND g.league_ref IS NOT NULL AND g.season_ref IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM league_seasons s WHERE s.provider = g.provider
           AND s.league_ref = g.league_ref AND s.season_ref = g.season_ref AND s.removed_at IS NOT NULL)
       ORDER BY g.starts_at DESC LIMIT 1`,
      teamId,
    )
    .toArray()[0];
  return row?.season ?? "";
}

type Row = {
  id: string;
  starts_at: number;
  opponent: string;
  status: string;
  result: string | null;
  goals_for: number | null;
  goals_against: number | null;
  provider: string | null;
  league_ref: string | null;
  ours: string | null;
  sheet: number;
  pp_for: number;
  pp_against: number;
  penalties: number;
  in_count: number | null;
};

/** The season's games as `countGoal` reads them, and what the season can say. */
export function goalSeasonGames(sql: Sql, teamId: string, season: string) {
  const rows = sql
    .exec<Row>(
      `SELECT g.id, g.starts_at, g.opponent, g.status, g.result, g.goals_for, g.goals_against,
         g.provider, g.league_ref, l.league_team_ref AS ours,
         (EXISTS (SELECT 1 FROM game_player_stats p WHERE p.provider = g.provider AND p.league_ref = g.league_ref AND p.game_ref = g.game_ref)
          OR EXISTS (SELECT 1 FROM game_goals x WHERE x.provider = g.provider AND x.league_ref = g.league_ref AND x.game_ref = g.game_ref)) AS sheet,
         (SELECT COUNT(*) FROM game_goals x WHERE x.provider = g.provider AND x.league_ref = g.league_ref AND x.game_ref = g.game_ref
           AND x.strength = 'PP' AND x.league_team_ref = l.league_team_ref) AS pp_for,
         (SELECT COUNT(*) FROM game_goals x WHERE x.provider = g.provider AND x.league_ref = g.league_ref AND x.game_ref = g.game_ref
           AND x.strength = 'PP' AND x.league_team_ref <> l.league_team_ref) AS pp_against,
         (SELECT COUNT(*) FROM penalties n WHERE n.game_id = g.id AND n.team_id = g.team_id AND n.superseded_at IS NULL) AS penalties,
         c.count AS in_count
       FROM games g
       LEFT JOIN team_league_links l ON l.team_id = g.team_id AND l.provider = g.provider
         AND l.league_ref = g.league_ref AND l.season_ref = g.season_ref
       LEFT JOIN game_evening_counts c ON c.game_id = g.id AND c.local_date = g.local_date
       WHERE g.team_id = ?1 AND g.kind IN ('game','playoff')
         AND (CASE WHEN ?2 = '' THEN g.provider IS NULL
              ELSE g.provider || ':' || g.league_ref || ':' || g.season_ref = ?2 END)
         AND (g.status IN ('final','forfeit') OR (g.status IN ('scheduled','postponed') AND g.archived_at IS NULL))
       ORDER BY g.starts_at, g.id`,
      teamId,
      season,
    )
    .toArray();
  const games: GoalGame[] = rows.map((row) => {
    const strength = row.sheet && row.ours !== null;
    return {
      id: row.id,
      startsAt: row.starts_at,
      opponent: row.opponent,
      played: row.status === "final" || row.status === "forfeit",
      forfeit: row.status === "forfeit",
      result: row.result,
      goalsFor: row.goals_for,
      goalsAgainst: row.goals_against,
      ppFor: strength ? row.pp_for : null,
      ppAgainst: strength ? row.pp_against : null,
      penalties:
        row.provider === null || row.sheet || row.penalties
          ? row.penalties
          : null,
      inCount: row.in_count,
    };
  });
  const archived =
    season !== "" &&
    sql
      .exec(
        "SELECT 1 FROM league_seasons WHERE provider || ':' || league_ref || ':' || season_ref = ? AND state = 'archived'",
        season,
      )
      .toArray().length > 0;
  const over =
    season !== "" &&
    (archived || (games.some((g) => g.played) && games.every((g) => g.played)));
  // Power play goals are offered only where a sheet has ever said a goal's strength.
  const strengths =
    season !== "" &&
    sql
      .exec(
        "SELECT 1 FROM game_goals WHERE provider || ':' || league_ref = ? AND strength <> '' LIMIT 1",
        season.split(":").slice(0, 2).join(":"),
      )
      .toArray().length > 0;
  const counted = games.some((g) => g.inCount !== null);
  const offered = (Object.keys(GOAL_KINDS) as GoalKind[]).filter((kind) =>
    kind === "pp" || kind === "pk" ? strengths : kind === "in" ? counted : true,
  );
  return { games, season: { schedule: season !== "", over }, offered };
}

export const liveGoals = (sql: Sql, teamId: string, season: string) =>
  sql
    .exec<GoalRow>(
      "SELECT * FROM season_goals WHERE team_id = ? AND season = ? AND removed_at IS NULL ORDER BY set_at, kind",
      teamId,
      season,
    )
    .toArray();

/** A season's goals with where each stands. A season left behind is over. */
export function goalsView(
  sql: Sql,
  teamId: string,
  season: string,
  /** The reader may set them, and sees where each kind stands before choosing. */
  writes = false,
) {
  const current = goalSeason(sql, teamId);
  const held = goalSeasonGames(sql, teamId, season);
  const over = held.season.over || season !== current;
  const rows = liveGoals(sql, teamId, season);
  const names = namesOf(
    sql,
    rows.map((row) => row.set_by),
  );
  const canEdit = writes && !over;
  return {
    teamId,
    season,
    over,
    most: MOST_GOALS,
    offered: over ? [] : held.offered,
    canEdit,
    ...(canEdit && {
      counts: held.offered.map((kind) => {
        const { now, played, left, rate } = countGoal(
          { kind, number: GOAL_KINDS[kind].max },
          held.games,
          held.season,
        );
        return { kind, now, played, left, rate };
      }),
    }),
    goals: rows.map((row) => ({
      kind: row.kind,
      number: row.number,
      version: row.version,
      setBy: names.get(row.set_by) ?? "Player",
      setAt: row.set_at,
      ...countGoal(row, held.games, { ...held.season, over }),
    })),
  };
}

/** Keeps the game that reached each goal, and drops it when a result is taken back. */
export function keepReachedGames(sql: Sql) {
  if (!tableExists(sql, "season_goals")) return;
  const teams = sql
    .exec<{ team_id: string; season: string }>(
      "SELECT DISTINCT team_id, season FROM season_goals WHERE removed_at IS NULL",
    )
    .toArray();
  for (const { team_id, season } of teams) {
    // A season left behind keeps what it ended with.
    if (goalSeason(sql, team_id) !== season) continue;
    const held = goalSeasonGames(sql, team_id, season);
    for (const goal of liveGoals(sql, team_id, season)) {
      const reached = countGoal(goal, held.games, held.season).reachedGame;
      if (reached !== goal.reached_game)
        sql.exec(
          "UPDATE season_goals SET reached_game = ? WHERE team_id = ? AND season = ? AND kind = ?",
          reached,
          team_id,
          season,
          goal.kind,
        );
    }
  }
}

const refuse = (message: string, field?: string) =>
  new GamedayRefusal(message, "bad-input", field);

/** goal-set, goal-change and goal-remove, inside the caller's transaction. */
export function goalAction(
  sql: Sql,
  caller: BenchCaller,
  now: number,
  input: Record<string, unknown>,
): BenchResult {
  const team = gamedayTeam(sql, caller, input.team);
  const { action, kind, number, version } = input;
  if (
    action !== "goal-set" &&
    action !== "goal-change" &&
    action !== "goal-remove"
  )
    throw new GamedayRefusal("That isn’t an action.", "unknown-action");
  if (!isGoalKind(kind)) throw refuse("Choose a goal", "kind");
  const season = goalSeason(sql, team);
  if (input.season !== season)
    throw new GamedayRefusal("This page is out of date.", "stale-page");
  const held = goalSeasonGames(sql, team, season);
  if (held.season.over)
    throw new GamedayRefusal("The season is over", "game-closed");
  const row = sql
    .exec<GoalRow>(
      "SELECT * FROM season_goals WHERE team_id = ? AND season = ? AND kind = ?",
      team,
      season,
      kind,
    )
    .toArray()[0];
  const live = row && row.removed_at === null ? row : null;
  const same = (current: GoalRow): BenchResult => ({
    saved: true,
    changed: false,
    current: { kind, number: current.number, version: current.version },
  });
  const moved = (current: GoalRow): BenchResult => ({
    conflict: {
      current:
        current.removed_at === null
          ? { kind, number: current.number, version: current.version }
          : { kind, removed: true, version: current.version },
      by: namesOf(sql, [current.set_by]).get(current.set_by) ?? null,
      at: current.set_at,
    },
  });
  if (action === "goal-remove") {
    if (!live) return { saved: true, changed: false, current: null };
    if (version !== live.version) return moved(live);
    sql.exec(
      "UPDATE season_goals SET removed_at = ?1, set_by = ?2, set_at = ?1, version = version + 1, reached_game = NULL WHERE team_id = ?3 AND season = ?4 AND kind = ?5",
      now,
      caller.personId,
      team,
      season,
      kind,
    );
    return { saved: true, changed: true, current: null };
  }
  if (!isGoalNumber(kind, number))
    throw refuse(
      GOAL_KINDS[kind].decimals
        ? `A number up to ${GOAL_KINDS[kind].max}, one decimal at most`
        : `A whole number up to ${GOAL_KINDS[kind].max}`,
      "number",
    );
  if (live && live.number === number) return same(live);
  if (action === "goal-set") {
    if (live) return moved(live);
    if (liveGoals(sql, team, season).length >= MOST_GOALS)
      throw refuse(`${MOST_GOALS} goals is the most. Remove one first`, "kind");
    if (!held.offered.includes(kind))
      throw refuse(
        kind === "in" ? "Not counted yet" : "The league doesn’t record it",
        "kind",
      );
  } else {
    if (!row) throw refuse("That goal isn’t there", "kind");
    if (!live || version !== live.version) return moved(row);
  }
  const counted = countGoal({ kind, number }, held.games, held.season);
  const { average, atMost } = GOAL_KINDS[kind];
  if (!average && !atMost && counted.state === "reached")
    throw refuse(`Already at ${counted.now}`, "number");
  const next = (row?.version ?? 0) + 1;
  sql.exec(
    `INSERT INTO season_goals (team_id, season, kind, number, set_by, set_at, version, reached_game, removed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT (team_id, season, kind) DO UPDATE SET number = excluded.number, set_by = excluded.set_by,
       set_at = excluded.set_at, version = excluded.version, reached_game = excluded.reached_game, removed_at = NULL`,
    team,
    season,
    kind,
    number,
    caller.personId,
    now,
    next,
    counted.reachedGame,
  );
  return {
    saved: true,
    changed: true,
    current: { kind, number, version: next },
  };
}
