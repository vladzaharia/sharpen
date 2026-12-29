// The goals of our games on their film: a row for each film with the stops and the scoreboard's goals its record shows, and
// the score sheet's goals tied to them. Shown are the goals that sheet and scoreboard both have, or without a sheet those
// of a scoreboard that adds up to the league's final; those tied to the stops alone are kept. Film, sheet and final change
// by themselves, so this is done again without the film. Goals
// set by hand belong to scrimmages, whose films have no job and no sheet: they get no row.
import type { Core } from "../../../core/module";
import { lineupSettings } from "../../smartmatch/method";
import type { ReplayGoal } from "../replay-goals";
import { filmReady } from "../resources";
import { recordOnly } from "../storage";
import { filmFolder } from "./again";
import { anchorsOf, goalStops, sheetOf, tieGoals } from "./anchors";
import {
  type AgreedGoal,
  agree,
  type BoardGoal,
  boardGoals,
  byFinal,
  type Final,
} from "./board";
import { goalFilm } from "./goal-film";
import { madeIn } from "./making";
import { type Moments, momentsOf, playOf } from "./moments";

type Sql = Pick<SqlStorage, "exec">;

const maxTries = 3;
/** Seconds until a film that could not be read is tried again, and until one of a team without Hone+ is looked at. */
const later = 600;
const nextDay = 86_400;

/**
 * `made`: the reading of the film it is from. `moments` empty: the film tells nothing. `tied` empty: there is no sheet, or
 * one that does not fit the film for sure. `board` empty: no scoreboard could be read. `agreed`: the sheet's goals that it
 * shows too, or without a sheet its own that the final proves. `ties`: the counts of them that were logged last.
 * `next_at` empty: nothing is to be done. `tries`: readings begun and not finished.
 */
export function initGoals(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_goal_moments (
    team_id TEXT NOT NULL, film TEXT NOT NULL, made TEXT,
    moments TEXT, tied TEXT, board TEXT, agreed TEXT, ties TEXT, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER,
    PRIMARY KEY(team_id,film),
    FOREIGN KEY(team_id,film) REFERENCES hone_path_films(team_id,film) ON DELETE CASCADE
  )`);
  // Each goes from its game to the job and so to the one row, by keys: a sheet's goals come many at a time.
  const trigger = (name: string, on: string, films: string) =>
    sql.exec(
      `CREATE TRIGGER IF NOT EXISTS hone_goals_${name} AFTER ${on} BEGIN
        UPDATE hone_goal_moments SET tied=NULL,agreed=NULL,next_at=0 WHERE (moments IS NOT NULL OR board IS NOT NULL) AND (team_id,film) IN (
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

/**
 * Whether there is a final of the league's counts too. Boards kept before do not mark where a number fell, so those films'
 * records are gone through again. Not those of a film that ever had a sheet: it shows its goals, which would be lost if
 * the record is gone.
 */
export function initGoalsByFinal(sql: Sql) {
  sql.exec(`CREATE TRIGGER IF NOT EXISTS hone_goals_final AFTER UPDATE OF status,result_source ON games
    WHEN (old.status,old.result_source) IS NOT (new.status,new.result_source) BEGIN
    UPDATE hone_goal_moments SET tied=NULL,agreed=NULL,next_at=0 WHERE (moments IS NOT NULL OR board IS NOT NULL) AND (team_id,film) IN (
      SELECT j.team_id,'game-'||j.id FROM hone_jobs j WHERE j.game_id=new.id); END`);
  sql.exec(
    "UPDATE hone_goal_moments SET moments=NULL,board=NULL,tries=0,next_at=0 WHERE board IS NOT NULL AND ties IS NULL",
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
  board: string | null;
  ties: string | null;
  tries: number;
  next_at: number;
};
/** The film that is due first, the newest of them. Or the one that is named, due or not. */
function due(sql: Sql, film: string | null = null): Film | undefined {
  return sql
    .exec<Film>(
      `SELECT f.team_id,f.film,f.made,f.parts,j.game_id,m.ties,
          CASE WHEN m.made IS f.made THEN m.moments END moments,
          CASE WHEN m.made IS f.made THEN m.board END board,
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

/** Seconds a film starts before a goal's moment, which can be said late. */
const before = 25;

/** The goals of this film that are proven, as its page shows them. */
export function shownGoals(sql: Sql, team: string, film: string): ReplayGoal[] {
  if (!hasGoals(sql)) return [];
  const [row] = sql
    .exec<{ agreed: string }>(
      `SELECT m.agreed FROM hone_goal_moments m
        JOIN hone_path_films f ON f.team_id=m.team_id AND f.film=m.film AND f.made IS m.made
        WHERE m.team_id=? AND m.film=? AND m.agreed IS NOT NULL`,
      team,
      film,
    )
    .toArray();
  if (!row) return [];
  return (JSON.parse(row.agreed) as AgreedGoal[]).map(
    ({ side, at, score }) => ({
      ...{ at: Math.max(0, at - before), stamp: at },
      forTeam: side === "ours",
      ...(score && { score }),
    }),
  );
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

/** The league's final of a game that was played: a forfeit, or a result entered by hand, is none. */
const finalOf = (sql: Sql, game: string) =>
  sql
    .exec<Omit<Final, "shootout"> & { shootout: number | null }>(
      `SELECT goals_for ours,goals_against theirs,decided_in='SO' shootout FROM games WHERE id=? AND status='final'
        AND result_source='league' AND goals_for IS NOT NULL AND goals_against IS NOT NULL`,
      game,
    )
    .toArray()[0];

/**
 * The goals that sheet and scoreboard both have, or without a sheet the board's that the final proves. Undefined: there is
 * neither sheet nor final. The log line says how a film was proven and in numbers how far: once for a game, and again
 * where it comes out otherwise.
 */
function check(
  sql: Sql,
  { game_id, ties: before }: Pick<Film, "game_id" | "ties">,
  board: BoardGoal[] | null,
) {
  const { goals: sheet, clock, all } = sheetOf(sql, game_id);
  const told = (proof: string, counts: object) => {
    if (JSON.stringify(counts) !== before)
      console.log(
        JSON.stringify({
          event: "goal_ties",
          proof,
          ...counts,
          ...(before && { again: true }),
        }),
      );
  };
  if (!sheet.length) {
    const final = finalOf(sql, game_id);
    if (!final) return;
    const { ours, theirs, shootout } = final;
    const found = byFinal(board ?? [], {
      ...{ ours, theirs },
      shootout: !!shootout,
    });
    const counts = {
      final: [ours, theirs],
      board: found.sums,
      shown: found.goals.length,
    };
    told(found.proven ? "final" : "none", counts);
    return { goals: board ? found.goals : undefined, counts };
  }
  const found = board && agree(board, sheet, clock, all);
  const agreed = found?.goals.length ?? 0;
  const counts = {
    ...{ sheet: sheet.length, agreed, late: found?.late ?? 0 },
    board_only: found ? found.board - agreed : 0,
    sheet_only: found ? sheet.length - agreed : 0,
    no_board: found ? 0 : sheet.length,
  };
  told(agreed ? "sheet" : "none", counts);
  return { goals: found?.goals, counts };
}

/** What a film's record says, whatever the sheet. */
type Known = { moments?: Moments | null; board?: BoardGoal[] | null };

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
    { moments = null, board = null }: Known,
    { tries = 0, at }: { tries?: number; at?: number } = {},
  ) =>
    storage.transactionSync(() => {
      // The files took their time: the film may be gone, have another record or belong to another game.
      const row = due(sql, film.film);
      if (row?.made !== made || row.parts !== film.parts) return;
      const waits = tries > 0 || at !== undefined;
      const tied = !waits && moments && tie(sql, row.game_id, moments);
      const checked = !waits && check(sql, row, board);
      sql.exec(
        `INSERT INTO hone_goal_moments(team_id,film,made,moments,tied,board,agreed,ties,tries,next_at)
          VALUES(?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(team_id,film) DO UPDATE SET made=excluded.made,moments=excluded.moments,tied=excluded.tied,
            board=excluded.board,agreed=excluded.agreed,ties=ifnull(excluded.ties,ties),tries=excluded.tries,next_at=excluded.next_at`,
        ...[teamId, film.film, made],
        ...[
          ...[moments, tied, board],
          ...(checked ? [checked.goals, checked.counts] : [null, null]),
        ].map((v) => (v ? JSON.stringify(v) : null)),
        ...[tries, at ?? null],
      );
    });
  const known: Known = {
    moments: film.moments === null ? null : JSON.parse(film.moments),
    board: film.board === null ? null : JSON.parse(film.board),
  };
  if (!filmReady(env) || !lineupSettings(sql, teamId).honePlusEnabled)
    return put(known, { tries: film.tries, at: now + nextDay });
  if (known.moments || known.board) return put(known);
  const prefix = madeIn({
    prefix: filmFolder({ guildId, teamId, film: film.film }),
    made: made ?? undefined,
  });
  // Counted before it is read: a reading that ends the object counts too. After the last it rests, until the film has
  // another record.
  const tries = film.tries + 1;
  put({}, tries < maxTries ? { tries, at: now + later } : { tries });
  try {
    const read = await goalFilm(env.HONE_FILM, prefix);
    if (!read) return put({});
    const seen = playOf(read);
    const { board } = read;
    put({
      moments: momentsOf(read, seen),
      board: board && !board.why ? boardGoals(board, read, seen.play) : null,
    });
  } catch {
    console.error(JSON.stringify({ event: "film_goals_failed", tries }));
  }
}
