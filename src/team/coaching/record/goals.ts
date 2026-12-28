// The goals of our games on their film: a row for each film with the stops its record shows, and the score sheet's goals
// tied to them. Either can change by itself, so the stops are kept and the tie is made again without the film. Goals
// set by hand belong to scrimmages, whose films have no job and no sheet: they get no row.
import type { Core } from "../../../core/module";
import { lineupSettings } from "../../smartmatch/method";
import type { ReplayGoal } from "../replay-goals";
import { filmReady } from "../resources";
import { recordOnly } from "../storage";
import { filmFolder } from "./again";
import { anchorsOf, goalStops, type TiedGoal, tieGoals } from "./anchors";
import { RATE } from "./form";
import { goalFilm } from "./goal-film";
import { madeIn } from "./making";
import { type Moments, momentsOf } from "./moments";

type Sql = Pick<SqlStorage, "exec">;

const maxTries = 3;
/** Seconds until a film that could not be read is tried again, and until one of a team without Hone+ is looked at. */
const later = 600;
const nextDay = 86_400;

/**
 * `made`: the reading of the film it is from. `moments` empty: the film tells nothing. `tied` empty: there is no sheet, or
 * one that does not fit the film for sure.
 * `next_at` empty: nothing is to be done. `tries`: readings begun and not finished.
 */
export function initGoals(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_goal_moments (
    team_id TEXT NOT NULL, film TEXT NOT NULL, made TEXT,
    moments TEXT, tied TEXT, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER,
    PRIMARY KEY(team_id,film),
    FOREIGN KEY(team_id,film) REFERENCES hone_path_films(team_id,film) ON DELETE CASCADE
  )`);
  // Each goes from its game to the job and so to the one row, by keys: a sheet's goals come many at a time.
  const trigger = (name: string, on: string, films: string) =>
    sql.exec(
      `CREATE TRIGGER IF NOT EXISTS hone_goals_${name} AFTER ${on} BEGIN
        UPDATE hone_goal_moments SET tied=NULL,next_at=0 WHERE moments IS NOT NULL AND (team_id,film) IN (
          SELECT j.team_id,'game-'||j.id FROM ${films}); END`,
    );
  const changes = [
    ["INSERT", "new"],
    ["UPDATE", "old"],
    ["UPDATE", "new"],
    ["DELETE", "old"],
  ] as const;
  for (const [on, row] of changes)
    trigger(
      `sheet_${on}_${row}`,
      `${on === "UPDATE" ? "UPDATE OF provider,league_ref,game_ref,league_team_ref,period,clock,strength,source" : on} ON game_goals`,
      `games g JOIN hone_jobs j ON j.game_id=g.id
        WHERE g.provider=${row}.provider AND g.league_ref=${row}.league_ref AND g.game_ref=${row}.game_ref`,
    );
  trigger(
    "game",
    "UPDATE OF game_id ON hone_jobs",
    "hone_jobs j WHERE j.id=new.id",
  );
  const league = (row: string) =>
    [
      ...["provider", "league_ref", "game_ref"],
      ...["decided_in", "goals_for", "goals_against"],
    ]
      .map((column) => `${row}.${column}`)
      .join();
  trigger(
    "league",
    `UPDATE OF provider,league_ref,game_ref,decided_in,goals_for,goals_against ON games WHEN (${league("old")}) IS NOT (${league("new")})`,
    "hone_jobs j WHERE j.game_id=new.id",
  );
  // Which side is ours. A reading of the league writes the link again as it was.
  const link = (row: string) =>
    ["team_id", "provider", "league_ref", "league_team_ref", "conflict"]
      .map((column) => `${row}.${column}`)
      .join();
  for (const [on, row] of changes)
    trigger(
      `link_${on}_${row}`,
      `${on} ON team_league_links${on === "UPDATE" ? ` WHEN (${link("old")}) IS NOT (${link("new")})` : ""}`,
      `games g JOIN hone_jobs j ON j.game_id=g.id
        WHERE g.team_id=${row}.team_id AND g.provider=${row}.provider AND g.league_ref=${row}.league_ref`,
    );
}

type Film = {
  team_id: string;
  film: string;
  /** Together they say which record it is. */
  made: string | null;
  parts: string;
  game_id: string;
  moments: string | null;
  tries: number;
  next_at: number;
};
/** The film that is due first, the newest of them. Or the one that is named, due or not. */
function due(sql: Sql, film: string | null = null): Film | undefined {
  return sql
    .exec<Film>(
      `SELECT f.team_id,f.film,f.made,f.parts,j.game_id,
          CASE WHEN m.made IS f.made THEN m.moments END moments,
          CASE WHEN m.film IS NOT NULL AND m.made IS f.made THEN m.tries ELSE 0 END tries,
          CASE WHEN m.film IS NOT NULL AND m.made IS f.made THEN m.next_at ELSE 0 END next_at
        FROM hone_path_films f JOIN hone_jobs j ON j.id=f.job AND j.team_id=f.team_id
        LEFT JOIN hone_goal_moments m ON m.team_id=f.team_id AND m.film=f.film
        WHERE j.level='own' AND j.state='complete' AND NOT ${recordOnly("j")}
          AND j.game_id IS NOT NULL AND j.kind NOT IN ('practice','scrimmage')
          AND CASE WHEN json_valid(j.coverage) THEN j.coverage->'$.replay.record' IS NOT NULL END
          AND CASE WHEN ?1 IS NULL THEN m.film IS NULL OR m.made IS NOT f.made OR m.next_at IS NOT NULL ELSE f.film=?1 END
        ORDER BY next_at,j.starts_at DESC,f.film LIMIT 1`,
      film,
    )
    .toArray()[0];
}

const hasGoals = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hone_goal_moments'",
    )
    .toArray().length > 0;

/** Seconds a film starts before a goal's stop, which can be said late. */
const before = 25;
/** A goal less sure than this is not shown. */
const floor = 90;

/** The goals that are tied to this film, as its page shows them. One whose side is not known is left out. */
export function shownGoals(sql: Sql, team: string, film: string): ReplayGoal[] {
  if (!hasGoals(sql)) return [];
  const [row] = sql
    .exec<{ tied: string; sheet: number }>(
      `SELECT m.tied,(SELECT count(*) FROM games g JOIN game_goals c
            ON c.provider=g.provider AND c.league_ref=g.league_ref AND c.game_ref=g.game_ref
          WHERE g.id=j.game_id AND c.period IN ('1','2','3')) sheet
        FROM hone_goal_moments m JOIN hone_path_films f ON f.team_id=m.team_id AND f.film=m.film AND f.made IS m.made
        JOIN hone_jobs j ON j.id=f.job AND j.team_id=f.team_id
        WHERE m.team_id=? AND m.film=? AND m.tied IS NOT NULL`,
      team,
      film,
    )
    .toArray();
  if (!row) return [];
  const goals: TiedGoal[] = JSON.parse(row.tied);
  // A goal left out, or of nobody known, would make every later score wrong.
  const whole = goals.length === row.sheet && goals.every((g) => g.side);
  let [us, them] = [0, 0];
  return goals.flatMap(({ side, whistle, sure }) => {
    if (side === "ours") us++;
    else them++;
    if (!side || whistle === null || sure < floor) return [];
    const stamp = whistle / RATE;
    return {
      at: Math.max(0, stamp - before),
      stamp,
      forTeam: side === "ours",
      ...(whole && { score: `${us}–${them}` }),
    };
  });
}

export function goalsWake(sql: Sql, now = Date.now()) {
  if (!hasGoals(sql)) return [];
  const next = due(sql);
  return next ? [Math.max(now, next.next_at * 1000)] : [];
}

/** Whether the game may have had overtime. One without a goal, or saved as regulation, is told by the score alone. */
const wentOn = (sql: Sql, game: string) =>
  sql
    .exec(
      `SELECT 1 FROM games g WHERE g.id=? AND (g.decided_in IN ('OT','SO') OR ifnull(abs(g.goals_for-g.goals_against),0)<=1
        OR EXISTS(SELECT 1 FROM game_goals c
        WHERE c.provider=g.provider AND c.league_ref=g.league_ref AND c.game_ref=g.game_ref AND c.period='OT'))`,
      game,
    )
    .toArray().length > 0;

/**
 * The sheet's goals on the film. Undefined: there is none, or none that has a clock. Or the film begins late and the game
 * may have had overtime, so that its three openers may be those of period 2, period 3 and overtime.
 */
function tie(sql: Sql, game: string, moments: Moments) {
  const sheet = anchorsOf(sql, game);
  if (!sheet.length || (moments.late && wentOn(sql, game))) return;
  const goals = tieGoals(moments, sheet);
  const sure = goals
    .flatMap((g) => (g.whistle === null ? [] : g.sure))
    .sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      event: "film_goals_tied",
      goals: goals.length,
      offClock: sheet.length - goals.length,
      tied: sure.length,
      stopsLeft: goalStops(moments).length - sure.length,
      sure: sure[sure.length >> 1] ?? 0,
    }),
  );
  return goals;
}

/** One film an alarm. Done again, it stores the same. */
export async function deliverGoals(core: Core) {
  const guildId = core.league?.guildId;
  const { env, storage } = core;
  const { sql } = storage;
  if (!guildId || !env) return;
  const now = Math.floor(Date.now() / 1000);
  const film = due(sql);
  if (!film || film.next_at > now) return;
  const { team_id: teamId, made } = film;
  const put = (
    moments: Moments | undefined,
    { tries = 0, at }: { tries?: number; at?: number } = {},
  ) =>
    storage.transactionSync(() => {
      // The files took their time: the film may be gone, have another record or belong to another game.
      const row = due(sql, film.film);
      if (row?.made !== made || row.parts !== film.parts) return;
      const tied =
        moments && at === undefined && tie(sql, row.game_id, moments);
      sql.exec(
        `INSERT INTO hone_goal_moments(team_id,film,made,moments,tied,tries,next_at) VALUES(?,?,?,?,?,?,?)
          ON CONFLICT(team_id,film) DO UPDATE SET made=excluded.made,moments=excluded.moments,tied=excluded.tied,
            tries=excluded.tries,next_at=excluded.next_at`,
        ...[teamId, film.film, made],
        moments ? JSON.stringify(moments) : null,
        tied ? JSON.stringify(tied) : null,
        ...[tries, at ?? null],
      );
    });
  const known: Moments | undefined =
    film.moments === null ? undefined : JSON.parse(film.moments);
  if (!filmReady(env) || !lineupSettings(sql, teamId).honePlusEnabled)
    return put(known, { tries: film.tries, at: now + nextDay });
  if (known) return put(known);
  const prefix = madeIn({
    prefix: filmFolder({ guildId, teamId, film: film.film }),
    made: made ?? undefined,
  });
  // Counted before it is read: a reading that ends the object counts too. After the last it rests, until the film has
  // another record.
  const tries = film.tries + 1;
  put(undefined, tries < maxTries ? { tries, at: now + later } : { tries });
  try {
    const read = await goalFilm(env.HONE_FILM, prefix);
    put(read && momentsOf(read));
  } catch {
    console.error(JSON.stringify({ event: "film_goals_failed", tries }));
  }
}
