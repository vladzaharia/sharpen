// The sweater numbers both teams dressed, for the league games whose film the learning store holds. Once a day, and when
// a results page brings new games, the server names its final games, the store says which of them lack their numbers, and
// the league is asked for the one official page. The numbers wait here until the store has them; names are dropped as the
// page arrives.
import type { Core } from "../../core/module";
import type { Env } from "../../env";
import { BACKGROUND_GAP_MS, leagueDay } from "../league/feed";
import { effectiveScope } from "../league/jobs";
import type { FeedResponse } from "../league/provider";
import { withheld } from "./job-sheets";
import { within } from "./record/store";
import type { Handed, SavedGame, SavedSheet, Wanted } from "./saved-sheet";
import { filmSheets, scoutSheetRequest } from "./scout-sheet";

/** The learning store's `Sheets`. */
export type SheetStore = {
  wants(games: SavedGame[]): Promise<Wanted>;
  put(games: SavedGame[], sheets: Handed[]): Promise<void>;
};

type Storage = Pick<DurableObjectStorage, "sql" | "kv">;
type Sql = Pick<SqlStorage, "exec">;
type SheetEnv = Pick<Env, "HONE_SHEETS">;
type Ref = {
  provider: string;
  league_ref: string;
  season_ref: string;
  game_ref: string;
};
type Asked = Ref & {
  tries: number;
  next_at: number;
  numbers: string | null;
  /** Of the last ask, while there are no numbers. */
  outcome: "partial" | "refused" | null;
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A sheet that was not whole is asked for again after this long, and this often in all. */
const AGAIN = 3 * DAY;
const TRIES = 3;
/** The most games the store takes at once. */
const GAMES = 500;
const NEXT = "saved-sheets-next";
/** No sheet is asked for before this: the pause after the last ask, or the day after a refusal. */
const WAIT = "saved-sheets-wait";
/** How many starts and team names the results had when last looked at, how many sheets came so far, and the last line of the log. */
const STARTS = "saved-sheets-starts";
const CAME = "saved-sheets-came";
const LOGGED = "saved-sheets-logged";
const ONE = "provider=? AND league_ref=? AND game_ref=?";
const refs = (r: Ref) => [r.provider, r.league_ref, r.game_ref] as const;

const has = (sql: Sql, query: string) => !!sql.exec(query).toArray().length;

export function initSavedSheets(sql: Sql) {
  // ADD COLUMN has no IF NOT EXISTS, so a rerun skips the column already there.
  for (const column of ["local_start", "home_name", "away_name"])
    if (
      !has(
        sql,
        `SELECT 1 FROM pragma_table_info('division_results') WHERE name='${column}'`,
      )
    )
      sql.exec(`ALTER TABLE division_results ADD COLUMN ${column} TEXT`);
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_saved_sheets (
    provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL, game_ref TEXT NOT NULL,
    key TEXT NOT NULL, tries INTEGER NOT NULL, next_at INTEGER NOT NULL, numbers TEXT,
    outcome TEXT,
    PRIMARY KEY (provider, league_ref, game_ref)
  ) STRICT`);
}

/** The newest final games of the divisions this server reads, with a name for both teams. */
const finalGames = (sql: Sql) =>
  sql
    .exec<Ref & SavedGame>(
      // Most teams of a division are named by its results pages alone. Two divisions can hold one game.
      `WITH named AS (SELECT provider,league_ref,season_ref,ref,name,MAX(seen) FROM (
           SELECT provider,league_ref,season_ref,league_team_ref ref,name,9e15 seen FROM league_teams
           UNION ALL SELECT provider,league_ref,season_ref,home_ref,home_name,fetched_at FROM division_results
           UNION ALL SELECT provider,league_ref,season_ref,away_ref,away_name,fetched_at FROM division_results)
         WHERE trim(name)<>'' GROUP BY provider,league_ref,season_ref,ref)
       SELECT r.provider,r.league_ref,r.season_ref,r.game_ref,r.local_start start,h.name home,a.name away
       FROM division_results r
       JOIN named h ON h.provider=r.provider AND h.league_ref=r.league_ref AND h.season_ref=r.season_ref AND h.ref=r.home_ref
       JOIN named a ON a.provider=r.provider AND a.league_ref=r.league_ref AND a.season_ref=r.season_ref AND a.ref=r.away_ref
       WHERE r.local_start IS NOT NULL
       GROUP BY r.provider,r.league_ref,r.game_ref ORDER BY r.local_start DESC LIMIT ${GAMES}`,
    )
    .toArray()
    // The store refuses a whole list for one name it cannot read.
    .filter(({ home, away }) =>
      [home, away].every(
        (name) => /^[^\p{Cc}]{1,80}$/u.test(name) && /[\p{L}\p{N}]/u.test(name),
      ),
    );

const said = ({ start, home, away }: SavedGame): SavedGame => ({
  start,
  home,
  away,
});

const asked = (sql: Sql) =>
  sql.exec<Asked>("SELECT * FROM hone_saved_sheets").toArray();

const drop = (sql: Sql, ref: Ref) =>
  sql.exec(`DELETE FROM hone_saved_sheets WHERE ${ONE}`, ...refs(ref));

/** When there is something to do, in milliseconds. */
export function savedSheetsWake(
  storage: Storage,
  env: SheetEnv,
  now: number,
): number[] {
  const { sql, kv } = storage;
  // The alarm asks this for every server, also for one whose store does not have the table yet.
  if (
    !env.HONE_SHEETS ||
    !has(sql, "SELECT 1 FROM sqlite_master WHERE name='hone_saved_sheets'")
  )
    return [];
  const due = asked(sql).flatMap((row) => (row.numbers ? [row.next_at] : []));
  // Also where no game has a start: then the log says that nothing could be tied.
  if (
    has(sql, "SELECT 1 FROM division_results LIMIT 1") ||
    has(sql, "SELECT 1 FROM hone_saved_sheets LIMIT 1")
  )
    due.push(kv.get<number>(NEXT) ?? 0);
  return due.map((at) => Math.max(now + 100, at));
}

/** From the alarm: hands over what waits here and asks for what is missing. False when nothing was due. */
export async function savedSheetsDay(core: Core): Promise<boolean> {
  const { storage, env, league } = core;
  const store = env?.HONE_SHEETS;
  const now = Date.now();
  if (!store || !league) return false;
  if (!savedSheetsWake(storage, env, 0).some((at) => at <= now)) return false;
  const { kv, sql } = storage;
  // Before the work: a run that is cut off or fails is tried again in an hour.
  kv.put(NEXT, now + HOUR);
  try {
    const games = finalGames(sql);
    await handOver(sql, store, games, now);
    const { films, tied, more } = await askMissing(
      core,
      league,
      store,
      games,
      now,
    );
    // Unless a results page has brought new games meanwhile.
    if (kv.get(NEXT) === now + HOUR)
      kv.put(NEXT, more ? (kv.get<number>(WAIT) ?? now) : now + DAY);
    report(storage, films, tied);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "saved_sheets_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  return true;
}

/** The numbers of a row; undefined when they cannot be read, so that one row does not hold back the others. */
function numbersOf({ numbers }: Asked): SavedSheet | undefined {
  try {
    return JSON.parse(numbers ?? "");
  } catch {
    return undefined;
  }
}

/** One line of counts, when one of them has changed. */
function report({ sql, kv }: Storage, films: number, tied: number) {
  const rows = asked(sql);
  const now = (outcome: string) =>
    rows.filter((row) => row.outcome === outcome).length;
  const line = JSON.stringify({
    event: "saved_sheets",
    films,
    tied,
    came: kv.get<number>(CAME) ?? 0,
    partial: now("partial"),
    refused: now("refused"),
  });
  if (kv.get(LOGGED) === line) return;
  kv.put(LOGGED, line);
  console.log(line);
}

async function handOver(
  sql: Sql,
  store: SheetStore,
  games: (Ref & SavedGame)[],
  now: number,
) {
  const due = asked(sql).filter((row) => row.numbers && row.next_at <= now);
  if (!due.length) return;
  for (const row of due)
    sql.exec(
      `UPDATE hone_saved_sheets SET next_at=? WHERE ${ONE}`,
      now + HOUR,
      ...refs(row),
    );
  const sheets = due.flatMap((row) => {
    const game = games.findIndex((g) => refs(g).join() === refs(row).join());
    const sheet = numbersOf(row);
    return game < 0 || !sheet ? [] : [{ game, sheet }];
  });
  if (sheets.length) await within(store.put(games.map(said), sheets));
  // One whose film has gone since is not kept there. Either way there is nothing left to do.
  for (const row of due) drop(sql, row);
}

/** `films` lack their numbers, `tied` of them are games of this server, and `more` are to be asked for in the next run. */
async function askMissing(
  core: Core,
  league: NonNullable<Core["league"]>,
  store: SheetStore,
  games: (Ref & SavedGame)[],
  now: number,
) {
  const { sql } = core.storage;
  const { films, games: places } = await within(store.wants(games.map(said)));
  const wanted = new Set(places);
  const missing = games.filter((_, i) => wanted.has(i));
  const known = new Map(asked(sql).map((row) => [refs(row).join(), row]));
  // Its film has gone, or another server handed the numbers in.
  for (const [ref, row] of known)
    if (!row.numbers && !missing.some((game) => refs(game).join() === ref))
      drop(sql, row);
  const scope = effectiveScope(core, league.fetch);
  // One sheet a run, and none before its time.
  let waiting = (core.storage.kv.get<number>(WAIT) ?? 0) > now;
  for (const game of missing) {
    const row = known.get(refs(game).join());
    if (row && (row.numbers || row.tries >= TRIES || row.next_at > now))
      continue;
    if (waiting) return { films, tied: missing.length, more: true };
    const { provider, league_ref: leagueRef, season_ref: seasonRef } = game;
    const request = await scoutSheetRequest(
      { teamId: "", provider, leagueRef, seasonRef, leagueTeamRef: "" },
      game.game_ref,
      { scope, guildId: league.guildId },
    );
    if (!request) continue;
    // Before it leaves, so that a run cut off here has counted it.
    sql.exec(
      `INSERT INTO hone_saved_sheets(provider,league_ref,season_ref,game_ref,key,tries,next_at) VALUES(?,?,?,?,?,1,?)
       ON CONFLICT DO UPDATE SET key=excluded.key,tries=tries+1,next_at=excluded.next_at,outcome=NULL`,
      provider,
      leagueRef,
      seasonRef,
      game.game_ref,
      request.key,
      now + AGAIN,
    );
    core.storage.kv.put(WAIT, now + BACKGROUND_GAP_MS);
    waiting = true;
    await league
      .feed(provider)
      .request(
        league.guildId,
        `saved-sheet:${game.game_ref}`,
        { ...request, cls: 0, background: true },
        scope,
      );
  }
  return { films, tied: missing.length, more: false };
}

/** The league's answer. What is not whole is asked again on its day. Results with new starts or names make the next run due now. */
export function savedSheetsResponse(
  { storage: { sql, kv } }: Core,
  response: FeedResponse,
) {
  const { starts } = sql
    .exec<{ starts: number }>(
      "SELECT COUNT(local_start)+COUNT(home_name)+COUNT(away_name) AS starts FROM division_results",
    )
    .one();
  if (starts !== (kv.get<number>(STARTS) ?? 0)) {
    kv.put(STARTS, starts);
    kv.put(NEXT, 0);
  }
  for (const row of sql
    .exec<Asked>(
      "SELECT * FROM hone_saved_sheets WHERE key=? AND numbers IS NULL",
      response.key,
    )
    .toArray()) {
    const { provider, league_ref: leagueRef } = row;
    if (response.refused) {
      // Nothing was sent. The day's budget and the server's own choice can be others the next day; the league's word stays.
      const barred = response.refused === "disallowed";
      if (!barred) kv.put(WAIT, Date.now() + DAY);
      sql.exec(
        `UPDATE hone_saved_sheets SET tries=?,next_at=?,outcome='refused' WHERE ${ONE}`,
        barred ? TRIES : row.tries - 1,
        leagueDay(Date.now()).endsAt,
        ...refs(row),
      );
      continue;
    }
    // The league said no: nothing more is asked today. Asked to slow down, the sheet keeps its try; refused, it does not,
    // so that one refused again and again rests after its last.
    if (response.status === 403 || response.status === 429) {
      kv.put(WAIT, Date.now() + DAY);
      sql.exec(
        `UPDATE hone_saved_sheets SET tries=?,outcome='refused' WHERE ${ONE}`,
        response.status === 429 ? row.tries - 1 : row.tries,
        ...refs(row),
      );
      continue;
    }
    const sheets = filmSheets(
      provider,
      row.game_ref,
      response,
      withheld(sql, { provider, leagueRef }),
    );
    if (!sheets) {
      sql.exec(
        `UPDATE hone_saved_sheets SET outcome='partial' WHERE ${ONE}`,
        ...refs(row),
      );
      continue;
    }
    const [home, away] = sheets.map(({ skaters, goalies }) => ({
      skaters: [...skaters].sort((a, b) => a - b),
      goalies: [...goalies].sort((a, b) => a - b),
    }));
    sql.exec(
      `UPDATE hone_saved_sheets SET numbers=?,next_at=0,outcome=NULL WHERE ${ONE}`,
      JSON.stringify({ home, away }),
      ...refs(row),
    );
    kv.put(CAME, (kv.get<number>(CAME) ?? 0) + 1);
  }
}
