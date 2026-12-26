/**
 * Who scored and who helped, as a Captain or Alternate says it on the night. This
 * list is what a game's goals are until the league's sheet says otherwise: every
 * reader of goals asks here (`goalsOf`, `countedLines`), so the precedence is
 * decided once.
 */

import { spellingsOf } from "../people/facts";
import { onGameMerged } from "./league/game-merged";
import { hiddenSql } from "./league/hidden";
import { sheetRowOf } from "./league/sheet-key";
import type { Sheet } from "./result";

type Sql = Pick<SqlStorage, "exec">;

export type NightGoal = { scorerId: string | null; assistIds: string[] };

export function nightGoalsSchema(sql: Sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS night_goals (
      game_id TEXT NOT NULL REFERENCES games(id), seq INTEGER NOT NULL,
      scorer_id TEXT REFERENCES people(id), assist1_id TEXT REFERENCES people(id), assist2_id TEXT REFERENCES people(id),
      by_id TEXT NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY (game_id, seq)
    );
    CREATE TRIGGER IF NOT EXISTS gameday_rev_goals_in AFTER INSERT ON night_goals
      BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
    CREATE TRIGGER IF NOT EXISTS gameday_rev_goals_up AFTER UPDATE ON night_goals
      BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
    CREATE TRIGGER IF NOT EXISTS gameday_rev_goals_out AFTER DELETE ON night_goals
      BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = OLD.game_id; END;
  `);
}

const LEAGUE_ONLY = new WeakSet<object>();

/** A handle that reads as if no night list existed: what a Discord message's sums are built from. */
export function leagueOnly(sql: Sql): Sql {
  const view = { exec: sql.exec.bind(sql) };
  LEAGUE_ONLY.add(view);
  return view;
}

/** The Workshop and the readers ask even when the team module never installed the table. */
const installed = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='night_goals'",
    )
    .toArray().length > 0;

/**
 * The league wins: it has said who scored once it has a goal of our side, or a
 * line of ours with a goal or an assist on it. `g` is the games table.
 */
const leagueHas = (g: string) => {
  const ours = (row: string) =>
    `(${row}.league_team_ref = ${g}.team_id OR ${row}.league_team_ref IN (SELECT k.league_team_ref FROM team_league_links k
       WHERE k.team_id = ${g}.team_id AND k.provider = ${g}.provider AND k.league_ref = ${g}.league_ref))`;
  return `(EXISTS (SELECT 1 FROM game_goals x WHERE ${sheetRowOf("x", g)} AND ${ours("x")})
    OR EXISTS (SELECT 1 FROM game_player_stats y WHERE ${sheetRowOf("y", g)} AND ${ours("y")}
      AND (COALESCE(y.goals, 0) > 0 OR COALESCE(y.assists, 0) > 0)))`;
};

/** Who played: marked here or late, or in the lineup, or In while there is no lineup; never a no-show. */
const PLAYED = `SELECT p.game_id, p.person_id FROM (
    SELECT game_id, person_id FROM attendance WHERE status IN ('here','late')
    UNION SELECT game_id, person_id FROM active_roster_slots WHERE person_id IS NOT NULL AND slot NOT LIKE 'SC%'
    UNION SELECT a.game_id, a.person_id FROM availability a WHERE a.status = 'in'
      AND NOT EXISTS (SELECT 1 FROM active_roster_slots r WHERE r.game_id = a.game_id)
  ) p WHERE NOT EXISTS (SELECT 1 FROM attendance n WHERE n.game_id = p.game_id AND n.person_id = p.person_id
    AND n.status IN ('no_show','excused'))`;

export const playedIn = (sql: Sql, gameId: string) =>
  sql
    .exec<{ person_id: string }>(
      `SELECT person_id FROM (${PLAYED}) WHERE game_id = ?`,
      gameId,
    )
    .toArray()
    .map((row) => row.person_id);

type Row = {
  scorer_id: string | null;
  assist1_id: string | null;
  assist2_id: string | null;
  by_id: string;
  at: number;
};

const stored = (sql: Sql, gameId: string) =>
  sql
    .exec<Row>(
      "SELECT scorer_id, assist1_id, assist2_id, by_id, at FROM night_goals WHERE game_id = ? ORDER BY seq",
      gameId,
    )
    .toArray();

/** A merge can leave one person on a goal twice: they are read once. */
const goalOf = (row: Row): NightGoal => ({
  scorerId: row.scorer_id,
  assistIds: [...new Set([row.assist1_id, row.assist2_id])].filter(
    (id): id is string => id !== null && id !== row.scorer_id,
  ),
});

/** The whole stored list, and the version a write must name: the list itself, without who wrote it. */
export function storedGoals(sql: Sql, gameId: string) {
  const rows = stored(sql, gameId);
  const goals = rows.map(goalOf);
  return {
    goals,
    version: JSON.stringify(
      goals.map((goal) => [goal.scorerId, ...goal.assistIds]),
    ),
    by: rows[0]?.by_id ?? null,
    at: rows[0]?.at ?? null,
  };
}

/**
 * Whose goals a game has. With `league`, the league's are read and the night's
 * are not counted or edited. Otherwise `goals` is the night's list, without the
 * ones above our score (they come back when the score does).
 */
export function goalsOf(
  sql: Sql,
  gameId: string,
): { league: boolean; goals: NightGoal[] } {
  if (LEAGUE_ONLY.has(sql) || !installed(sql))
    return { league: false, goals: [] };
  const game = sql
    .exec<{ status: string; goals_for: number | null; league: number }>(
      `SELECT g.status, g.goals_for, ${leagueHas("g")} AS league FROM games g WHERE g.id = ?`,
      gameId,
    )
    .toArray()[0];
  if (!game || game.league) return { league: game?.league === 1, goals: [] };
  const over = game.status === "final" || game.status === "forfeit";
  return {
    league: false,
    goals: over
      ? stored(sql, gameId)
          .slice(0, game.goals_for ?? 0)
          .map(goalOf)
      : [],
  };
}

export function replaceNightGoals(
  sql: Sql,
  gameId: string,
  goals: NightGoal[],
  by: string,
  now: number,
) {
  sql.exec("DELETE FROM night_goals WHERE game_id = ?", gameId);
  goals.forEach((goal, i) => {
    sql.exec(
      "INSERT INTO night_goals (game_id, seq, scorer_id, assist1_id, assist2_id, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      gameId,
      i + 1,
      goal.scorerId,
      goal.assistIds[0] ?? null,
      goal.assistIds[1] ?? null,
      by,
      now,
    );
  });
}

/** Points by person in one night's list, most first (goals break a tie). */
function points(goals: NightGoal[]) {
  const held = new Map<string, { goals: number; assists: number }>();
  const of = (id: string) => {
    const line = held.get(id) ?? { goals: 0, assists: 0 };
    held.set(id, line);
    return line;
  };
  for (const goal of goals) {
    if (goal.scorerId) of(goal.scorerId).goals++;
    for (const id of goal.assistIds) of(id).assists++;
  }
  return new Map(
    [...held].sort(
      ([, a], [, b]) =>
        b.goals + b.assists - (a.goals + a.assists) || b.goals - a.goals,
    ),
  );
}

/** MVP suggestions keep their order, but the night's top scorer comes first. */
export function topScorerFirst(sql: Sql, gameId: string, candidates: string[]) {
  const top = [...points(goalsOf(sql, gameId).goals).keys()].find((id) =>
    candidates.includes(id),
  );
  return top ? [top, ...candidates.filter((id) => id !== top)] : candidates;
}

/** The game's sheet with the night's goals on our side, or the sheet as it was. */
export function withNightGoals(
  sql: Sql,
  gameId: string,
  sheet: Sheet | null,
  nobody: string,
): Sheet | null {
  const { goals } = goalsOf(sql, gameId);
  if (!goals.length) return sheet;
  const players = new Map(sheet?.players);
  const refs = new Map<string, string>();
  for (const [ref, player] of players)
    if (player.ours) {
      if (player.personId) refs.set(player.personId, ref);
      players.set(ref, { ...player, goals: 0, assists: 0 });
    }
  const counted = points(goals);
  const names = spellingsOf(sql, [...counted.keys()]);
  const hidden = hiddenSql(sql, "s.provider", "s.league_ref", "s.player_ref");
  for (const [personId, line] of counted) {
    const ref = refs.get(personId) ?? `night:${personId}`;
    refs.set(personId, ref);
    const player = players.get(ref) ?? {
      personId,
      name: names.get(personId)?.[0] ?? "",
      number:
        sql
          .exec<{ number: string }>(
            `SELECT s.sheet_number AS number FROM game_player_stats s LEFT JOIN player_league_links k
               ON k.provider = s.provider AND k.league_ref = s.league_ref AND k.player_ref = s.player_ref AND k.conflict IS NULL
             WHERE COALESCE(k.person_id, s.person_id) = ? AND s.sheet_number <> ''
               AND NOT ${hidden} ORDER BY s.fetched_at DESC LIMIT 1`,
            personId,
          )
          .toArray()[0]?.number ?? "",
      goalie: false,
      pim: null,
      saves: null,
      goalsAgainst: null,
      ours: true,
    };
    players.set(ref, { ...player, ...line });
  }
  const ref = (id: string) => refs.get(id) as string;
  return {
    players,
    goals: [
      ...(sheet?.goals.filter((goal) => !goal.ours) ?? []),
      ...goals.map((goal) => ({
        ours: true,
        period: "",
        clock: "",
        scorer: goal.scorerId && ref(goal.scorerId),
        ...(!goal.scorerId && { nobody }),
        assists: goal.assistIds.map(ref),
      })),
    ],
  };
}

/** The games whose night list counts, with their sheet keys and our side's ref. */
const NIGHT_GAMES = `SELECT g.id, g.goals_for,
    COALESCE(g.provider, 'team') AS provider, COALESCE(g.league_ref, g.team_id) AS league_ref, COALESCE(g.game_ref, g.id) AS game_ref,
    COALESCE((SELECT k.league_team_ref FROM team_league_links k WHERE k.team_id = g.team_id AND k.provider = g.provider
      AND k.league_ref = g.league_ref AND k.season_ref = g.season_ref LIMIT 1), g.team_id) AS team_ref
  FROM games g
  WHERE g.status IN ('final','forfeit')
    AND EXISTS (SELECT 1 FROM night_goals e WHERE e.game_id = g.id AND e.seq <= g.goals_for)
    AND NOT ${leagueHas("g")}`;

const COLUMNS =
  "provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goalie, person_id, goals, assists, pim, shots_against, goals_against, saves, minutes";

const NAMED = `WITH night AS (${NIGHT_GAMES}),
  named AS (SELECT e.* FROM night n JOIN night_goals e ON e.game_id = n.id AND e.seq <= n.goals_for)`;

const COUNTED = `(${NAMED},
  points AS (SELECT game_id, person_id, SUM(goal) AS goals, SUM(1 - goal) AS assists FROM (
      SELECT game_id, scorer_id AS person_id, 1 AS goal FROM named
      UNION ALL SELECT game_id, assist1_id, 0 FROM named WHERE assist1_id IS NOT scorer_id
      UNION ALL SELECT game_id, assist2_id, 0 FROM named WHERE assist2_id IS NOT scorer_id AND assist2_id IS NOT assist1_id
    ) WHERE person_id IS NOT NULL GROUP BY game_id, person_id),
  sheet AS (SELECT n.id AS game_id, s.provider, s.league_ref, s.game_ref, s.player_ref, COALESCE(k.person_id, s.person_id) AS who
    FROM night n JOIN game_player_stats s ON s.provider = n.provider AND s.league_ref = n.league_ref
      AND s.game_ref = n.game_ref AND s.league_team_ref = n.team_ref
    LEFT JOIN player_league_links k ON k.provider = s.provider AND k.league_ref = s.league_ref
      AND k.player_ref = s.player_ref AND k.conflict IS NULL),
  dressed AS (SELECT game_id, person_id FROM points
    UNION SELECT d.game_id, d.person_id FROM (${PLAYED}) d JOIN night n ON n.id = d.game_id
      WHERE NOT EXISTS (SELECT 1 FROM sheet h WHERE h.game_id = d.game_id)
        AND NOT EXISTS (SELECT 1 FROM active_roster_slots r WHERE r.game_id = d.game_id AND r.person_id = d.person_id AND r.position = 'G'))
  SELECT ${COLUMNS} FROM game_player_stats s
    WHERE NOT EXISTS (SELECT 1 FROM night n WHERE n.provider = s.provider AND n.league_ref = s.league_ref
      AND n.game_ref = s.game_ref AND n.team_ref = s.league_team_ref)
  UNION ALL
  SELECT s.provider, s.league_ref, s.game_ref, s.player_ref, s.league_team_ref, s.sheet_name, s.sheet_number, s.goalie, s.person_id,
      COALESCE(p.goals, 0), COALESCE(p.assists, 0), s.pim, s.shots_against, s.goals_against, s.saves, s.minutes
    FROM sheet h JOIN game_player_stats s ON s.provider = h.provider AND s.league_ref = h.league_ref
      AND s.game_ref = h.game_ref AND s.player_ref = h.player_ref
    LEFT JOIN points p ON p.game_id = h.game_id AND p.person_id = h.who
  UNION ALL
  SELECT n.provider, n.league_ref, n.game_ref, 'night:' || d.person_id, n.team_ref, d.person_id, '', 0, d.person_id,
      COALESCE(p.goals, 0), COALESCE(p.assists, 0), NULL, NULL, NULL, NULL, NULL
    FROM dressed d JOIN night n ON n.id = d.game_id
    LEFT JOIN points p ON p.game_id = d.game_id AND p.person_id = d.person_id
    WHERE NOT EXISTS (SELECT 1 FROM sheet h WHERE h.game_id = d.game_id AND h.who = d.person_id))`;

/**
 * The player lines that sums read, in `game_player_stats`'s own shape: the table
 * itself until a night list exists, else with the lists that count laid over it.
 */
export const countedLines = (sql: Sql) =>
  !LEAGUE_ONLY.has(sql) &&
  installed(sql) &&
  sql.exec("SELECT 1 FROM night_goals LIMIT 1").toArray().length
    ? COUNTED
    : "game_player_stats";

/** Who helped on a person's goals in the night lists that count, with the game's season. */
export const nightAssists = (sql: Sql, personId: string) =>
  !LEAGUE_ONLY.has(sql) && installed(sql)
    ? sql
        .exec<{ season: string | null; personId: string }>(
          `${NAMED}
           SELECT g.provider || ':' || g.league_ref || ':' || g.season_ref AS season, a.value AS personId
           FROM named e JOIN games g ON g.id = e.game_id,
             json_each(json_array(e.assist1_id, NULLIF(e.assist2_id, e.assist1_id))) a
           WHERE e.scorer_id = ?1 AND a.value IS NOT NULL AND a.value <> ?1`,
          personId,
        )
        .toArray()
    : [];

/** Someone taken off a team is no longer named in its games, as a scorer, a helper or the writer. */
export function forgetScorer(sql: Sql, teamId: string, personId: string) {
  if (!installed(sql)) return;
  for (const column of ["scorer_id", "assist1_id", "assist2_id"])
    sql.exec(
      `UPDATE night_goals SET ${column} = NULL WHERE ${column} = ? AND game_id IN (SELECT id FROM games WHERE team_id = ?)`,
      personId,
      teamId,
    );
  sql.exec(
    "UPDATE night_goals SET by_id = '' WHERE by_id IN (SELECT discord_id FROM profiles WHERE person_id = ?) AND game_id IN (SELECT id FROM games WHERE team_id = ?)",
    personId,
    teamId,
  );
}

/** Two games that are one: the surviving game's list stays; without one, the other's moves. */
onGameMerged(
  "night_goals",
  (sql, from, to) => {
    if (
      !sql.exec("SELECT 1 FROM night_goals WHERE game_id = ?", to).toArray()
        .length
    )
      sql.exec(
        "UPDATE night_goals SET game_id = ? WHERE game_id = ?",
        to,
        from,
      );
    sql.exec("DELETE FROM night_goals WHERE game_id = ?", from);
  },
  { tables: ["night_goals"] },
);
