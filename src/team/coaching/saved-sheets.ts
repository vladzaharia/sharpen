// The sweater numbers both teams dressed, for the league games whose film the learning store holds. Once a day the
// server names its final games, the store says which of them lack their numbers, and the league is asked for the one
// official page. The numbers wait here until the store has them; names are dropped as the page arrives.
import type { Core } from "../../core/module";
import type { Env } from "../../env";
import { effectiveScope } from "../league/jobs";
import type { FeedResponse } from "../league/provider";
import { withheld } from "./job-sheets";
import { within } from "./record/store";
import type { SavedGame, SavedSheet } from "./saved-sheet";
import { filmSheets, scoutSheetRequest } from "./scout-sheet";

/** The learning store's `Sheets`. */
export type SheetStore = {
  /** Which of these games, by their place in the list, have film there and no numbers. */
  wants(games: SavedGame[]): Promise<number[]>;
  put(game: SavedGame, sheet: SavedSheet): Promise<{ kept: boolean }>;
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
type Asked = Ref & { tries: number; next_at: number; numbers: string | null };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A sheet that was not whole is asked for again after this long, and this often in all. */
const AGAIN = 3 * DAY;
const TRIES = 3;
const PER_DAY = 20;
/** The most games the store takes at once. */
const GAMES = 500;
const NEXT = "saved-sheets-next";
const ONE = "provider=? AND league_ref=? AND game_ref=?";
const refs = (r: Ref) => [r.provider, r.league_ref, r.game_ref] as const;

const has = (sql: Sql, query: string) => !!sql.exec(query).toArray().length;

export function initSavedSheets(sql: Sql) {
  // ADD COLUMN has no IF NOT EXISTS, so a rerun skips the column already there.
  if (
    !has(
      sql,
      "SELECT 1 FROM pragma_table_info('division_results') WHERE name='local_start'",
    )
  )
    sql.exec("ALTER TABLE division_results ADD COLUMN local_start TEXT");
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_saved_sheets (
    provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL, game_ref TEXT NOT NULL,
    key TEXT NOT NULL, tries INTEGER NOT NULL, next_at INTEGER NOT NULL, numbers TEXT,
    PRIMARY KEY (provider, league_ref, game_ref)
  ) STRICT`);
}

/** The newest final games of the divisions this server reads, with a name for both teams. */
const finalGames = (sql: Sql) =>
  sql
    .exec<Ref & SavedGame>(
      // Two divisions can hold one game.
      `SELECT r.provider,r.league_ref,r.season_ref,r.game_ref,r.local_start start,h.name home,a.name away
       FROM division_results r
       JOIN league_teams h ON h.provider=r.provider AND h.league_ref=r.league_ref AND h.season_ref=r.season_ref
         AND h.league_team_ref=r.home_ref
       JOIN league_teams a ON a.provider=r.provider AND a.league_ref=r.league_ref AND a.season_ref=r.season_ref
         AND a.league_team_ref=r.away_ref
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
  if (
    has(
      sql,
      "SELECT 1 FROM division_results WHERE local_start IS NOT NULL LIMIT 1",
    ) ||
    has(sql, "SELECT 1 FROM hone_saved_sheets LIMIT 1")
  )
    due.push(kv.get<number>(NEXT) ?? 0);
  return due.map((at) => Math.max(now + 100, at));
}

/** From the alarm: hands over what waits here, and once a day asks what is missing. */
export async function savedSheetsDay(core: Core) {
  const { storage, env, league } = core;
  const store = env?.HONE_SHEETS;
  const now = Date.now();
  if (!store || !league) return;
  if (!savedSheetsWake(storage, env, 0).some((at) => at <= now)) return;
  const daily = (storage.kv.get<number>(NEXT) ?? 0) <= now;
  // Before the work: a run that is cut off or fails is tried again in an hour.
  if (daily) storage.kv.put(NEXT, now + HOUR);
  try {
    await handOver(storage.sql, store, now);
    if (!daily) return;
    await askMissing(core, league, store, now);
    storage.kv.put(NEXT, now + DAY);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "saved_sheets_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

async function handOver(sql: Sql, store: SheetStore, now: number) {
  const due = asked(sql).filter((row) => row.numbers && row.next_at <= now);
  if (!due.length) return;
  for (const row of due)
    sql.exec(
      `UPDATE hone_saved_sheets SET next_at=? WHERE ${ONE}`,
      now + HOUR,
      ...refs(row),
    );
  const games = finalGames(sql);
  for (const row of due) {
    const game = games.find((g) => refs(g).join() === refs(row).join());
    // Not kept: the film has gone since. Either way there is nothing left to do.
    if (game)
      await within(store.put(said(game), JSON.parse(row.numbers as string)));
    drop(sql, row);
  }
}

async function askMissing(
  core: Core,
  league: NonNullable<Core["league"]>,
  store: SheetStore,
  now: number,
) {
  const { sql } = core.storage;
  const games = finalGames(sql);
  const wanted = new Set(
    games.length ? await within(store.wants(games.map(said))) : [],
  );
  const missing = games.filter((_, i) => wanted.has(i));
  const known = new Map(asked(sql).map((row) => [refs(row).join(), row]));
  // Its film has gone, or another server handed the numbers in.
  for (const [ref, row] of known)
    if (!row.numbers && !missing.some((game) => refs(game).join() === ref))
      drop(sql, row);
  const scope = effectiveScope(core, league.fetch);
  let sent = 0;
  for (const game of missing) {
    const row = known.get(refs(game).join());
    if (row && (row.numbers || row.tries >= TRIES || row.next_at > now))
      continue;
    if (sent++ === PER_DAY) return;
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
       ON CONFLICT DO UPDATE SET key=excluded.key,tries=tries+1,next_at=excluded.next_at`,
      provider,
      leagueRef,
      seasonRef,
      game.game_ref,
      request.key,
      now + AGAIN,
    );
    await league
      .feed(provider)
      .request(
        league.guildId,
        `saved-sheet:${game.game_ref}`,
        { ...request, cls: 0 },
        scope,
      );
  }
}

/** The league's answer. What is not whole leaves the row as it is, to be asked again on its day. */
export function savedSheetsResponse(
  { storage: { sql } }: Core,
  response: FeedResponse,
) {
  for (const row of sql
    .exec<Asked>(
      "SELECT * FROM hone_saved_sheets WHERE key=? AND numbers IS NULL",
      response.key,
    )
    .toArray()) {
    const { provider, league_ref: leagueRef } = row;
    if (response.refused) {
      // Nothing was sent. The day's budget passes; what the league or the server does not allow does not.
      sql.exec(
        `UPDATE hone_saved_sheets SET tries=? WHERE ${ONE}`,
        response.refused === "budget" ? row.tries - 1 : TRIES,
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
    if (!sheets) continue;
    const [home, away] = sheets.map(({ skaters, goalies }) => ({
      skaters: [...skaters].sort((a, b) => a - b),
      goalies: [...goalies].sort((a, b) => a - b),
    }));
    sql.exec(
      `UPDATE hone_saved_sheets SET numbers=?,next_at=0 WHERE ${ONE}`,
      JSON.stringify({ home, away }),
      ...refs(row),
    );
  }
}
