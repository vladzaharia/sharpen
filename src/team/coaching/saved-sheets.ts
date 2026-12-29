// The sweater numbers of both teams' season, for the league games whose film the learning store holds. Once a day, and
// when a results page brings new games, the server names its final games and the store says which of them lack their
// numbers. Each of their teams' page of the season is asked for behind everything else, at most once a week and once
// more after a game it was read too early for; the league's feed often has it from the division read. Names are dropped
// as the page arrives.
import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../../core/module";
import type { Env } from "../../env";
import { sha256Hex } from "../../sha256";
import { leagueDay } from "../league/feed";
import { effectiveScope } from "../league/jobs";
import type { FeedResponse } from "../league/provider";
import { leagueSource } from "../league/source";
import { normalizeName } from "../league/util";
import { withheld } from "./job-sheets";
import { within } from "./record/store";
import type { Handed, SavedGame, SavedSheet, Wanted } from "./saved-sheet";
import { sheetAskKey } from "./scout-sheet";

/** The learning store's `Sheets`. */
export type SheetStore = {
  wants(games: SavedGame[]): Promise<Wanted>;
  put(games: SavedGame[], sheets: Handed[]): Promise<void>;
};

type Storage = Pick<DurableObjectStorage, "sql" | "kv">;
type Sql = Pick<SqlStorage, "exec">;
type SheetEnv = Pick<Env, "HONE_SHEETS">;
type League = NonNullable<Core["league"]>;
type Game = SavedGame & {
  provider: string;
  league_ref: string;
  season_ref: string;
  home_ref: string;
  away_ref: string;
};
/** One team's season as it was asked for. */
type Asked = {
  provider: string;
  league_ref: string;
  season_ref: string;
  /** The team, as `season/team`. */
  game_ref: string;
  key: string;
  /** While there are numbers they hold until then; without them the page is not asked for again before. */
  next_at: number;
  numbers: string | null;
  /** Of the last ask, while there are no numbers. */
  outcome: "partial" | "refused" | null;
};
type Dressed = SavedSheet["home"];
/** As a row keeps them: with when the page was read, and a hash of who of the league was left out then. */
type Held = Dressed & { at: number; out: string };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
/** A list is of a game only when its page was read this long after the game's start. */
const LISTED = 12 * HOUR;
/** A team with fewer numbers than this has no list to go by. */
const FEWEST = 8;
/** The most games the store takes at once. */
const GAMES = 500;
const NEXT = "saved-sheets-next";
/** How many starts and team names the results had when last looked at, how many lists came so far, and the last line of the log. */
const STARTS = "saved-sheets-starts";
const CAME = "saved-sheets-came";
const LOGGED = "saved-sheets-logged";
const ONE = "provider=? AND league_ref=? AND game_ref=?";
const refs = (r: Pick<Asked, "provider" | "league_ref" | "game_ref">) =>
  [r.provider, r.league_ref, r.game_ref] as const;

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
    .exec<Game>(
      // Most teams of a division are named by its results pages alone. Two divisions can hold one game.
      `WITH named AS (SELECT provider,league_ref,season_ref,ref,name,MAX(seen) FROM (
           SELECT provider,league_ref,season_ref,league_team_ref ref,name,9e15 seen FROM league_teams
           UNION ALL SELECT provider,league_ref,season_ref,home_ref,home_name,fetched_at FROM division_results
           UNION ALL SELECT provider,league_ref,season_ref,away_ref,away_name,fetched_at FROM division_results)
         WHERE trim(name)<>'' GROUP BY provider,league_ref,season_ref,ref)
       SELECT r.provider,r.league_ref,r.season_ref,r.home_ref,r.away_ref,r.local_start start,h.name home,a.name away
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
  // Also where no game has a start: then the log says that nothing could be tied.
  return has(sql, "SELECT 1 FROM division_results LIMIT 1") ||
    has(sql, "SELECT 1 FROM hone_saved_sheets LIMIT 1")
    ? [Math.max(now + 100, kv.get<number>(NEXT) ?? 0)]
    : [];
}

/** The people of a league who are left out. */
const leftOut = (sql: Sql, provider: string, leagueRef: string) =>
  new Set(
    sql
      .exec<{ player_ref: string }>(
        "SELECT player_ref FROM excluded_league_players WHERE provider=? AND league_ref=?",
        provider,
        leagueRef,
      )
      .toArray()
      .map((found) => found.player_ref),
  );

/** Tells one choice of people left out from another, without naming anybody. */
const whoIsOut = (sql: Sql, provider: string, leagueRef: string) =>
  sha256Hex(
    new TextEncoder().encode(
      JSON.stringify([...leftOut(sql, provider, leagueRef)].sort()),
    ),
  );

const listedFrom = ({ provider, start }: Game) =>
  Temporal.PlainDateTime.from(start).toZonedDateTime(
    leagueSource(provider)?.zone ?? "America/Los_Angeles",
  ).epochMilliseconds + LISTED;

/** From the alarm: hands over what waits here and asks for what is missing. False when nothing was due. */
export async function savedSheetsDay(core: Core): Promise<boolean> {
  const { storage, env, league } = core;
  const store = env?.HONE_SHEETS;
  const now = Date.now();
  if (!store || !league) return false;
  if (!savedSheetsWake(storage, env, 0).some((at) => at <= now)) return false;
  const { kv } = storage;
  // Before the work: a run that is cut off or fails is tried again in an hour.
  kv.put(NEXT, now + HOUR);
  try {
    const { films, tied } = await lookUp(core, league, store, now);
    // Unless a results page or a team's numbers have come meanwhile.
    if (kv.get(NEXT) === now + HOUR) kv.put(NEXT, now + DAY);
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

/**
 * Hands over the games whose two teams have their numbers, and asks for the teams that are missing. `films` lack their
 * numbers, `tied` of them are games of this server.
 */
async function lookUp(
  core: Core,
  league: League,
  store: SheetStore,
  now: number,
) {
  const { sql } = core.storage;
  const games = finalGames(sql);
  const named = games.map(said);
  const { films, games: places } = await within(store.wants(named));
  const known = new Map(asked(sql).map((row) => [refs(row).join(), row]));
  // `from`: of the team's games that can be listed by now, when the newest was.
  const teams = new Map<string, { team: string; row: Asked; from: number }>();
  const sheets: Handed[] = [];
  for (const [place, game] of games.entries()) {
    if (!places.includes(place)) continue;
    const { provider, league_ref, season_ref } = game;
    const from = listedFrom(game);
    const [home, away] = [game.home_ref, game.away_ref].map((team) => {
      const game_ref = `${season_ref}/${team}`;
      const ref = refs({ provider, league_ref, game_ref }).join();
      const row = known.get(ref) ?? {
        ...{ provider, league_ref, season_ref, game_ref },
        ...{ key: "", next_at: 0, numbers: null, outcome: null },
      };
      const ripe = from <= now ? from : 0;
      teams.set(ref, {
        team,
        row,
        from: Math.max(ripe, teams.get(ref)?.from ?? 0),
      });
      if (!row.numbers || row.next_at <= now) return undefined;
      const { at, out, ...held } = JSON.parse(row.numbers) as Held;
      // Numbers from before somebody else was left out may still hold theirs.
      return at >= from && out === whoIsOut(sql, provider, league_ref)
        ? held
        : undefined;
    });
    if (home && away) sheets.push({ game: place, sheet: { home, away } });
  }
  if (sheets.length) await within(store.put(named, sheets));
  for (const [ref, row] of known) {
    if (teams.has(ref)) continue;
    // A team's row remembers this week's ask. A game's row is a score sheet from before, which is asked for no more.
    if (row.game_ref.includes("/")) {
      if (row.next_at > now) continue;
    } else if (!row.numbers) await takeBack(core, league, row);
    sql.exec(`DELETE FROM hone_saved_sheets WHERE ${ONE}`, ...refs(row));
  }
  const scope = effectiveScope(core, league.fetch);
  for (const { team, row, from } of teams.values()) {
    const early = row.numbers && (JSON.parse(row.numbers) as Held).at < from;
    if (from && (row.next_at <= now || early))
      await ask(core, league, scope, team, row, from, now);
  }
  return { films, tied: places.length };
}

/** Takes back a score sheet that still waits at the league, unless a job or a video waits for it too. */
async function takeBack({ storage }: Core, league: League, row: Asked) {
  const { sql, kv } = storage;
  const waits = sql
    .exec(
      `SELECT 1 FROM league_jobs WHERE request_key=? AND state IN ('due','waiting')
       UNION ALL SELECT 1 FROM hone_sheet_asks WHERE key=?`,
      row.key,
      row.key,
    )
    .toArray().length;
  if (!waits && !kv.get(sheetAskKey(row.key)))
    await league.feed(row.provider).forget(league.guildId, [row.key]);
}

/** Asks for one team's page of the season, the one the division read asks for, so that the feed shares it. */
async function ask(
  { storage: { sql } }: Core,
  league: League,
  scope: ReturnType<typeof effectiveScope>,
  team: string,
  row: Asked,
  from: number,
  now: number,
) {
  const { provider, league_ref: leagueRef, season_ref: seasonRef } = row;
  const source = leagueSource(provider);
  const request =
    source?.divisionStats &&
    (await source.request(
      {
        id: `saved-numbers:${team}`,
        kind: "division-stats",
        payload: { provider, leagueRef, seasonRef, leagueTeamRef: team },
      },
      { scope, guildId: league.guildId, secret: async () => null },
    ));
  if (!request) return;
  // Before it leaves, so that a run cut off here has counted it.
  sql.exec(
    `INSERT INTO hone_saved_sheets(provider,league_ref,season_ref,game_ref,key,tries,next_at) VALUES(?,?,?,?,?,1,?)
     ON CONFLICT DO UPDATE SET key=excluded.key,next_at=excluded.next_at,numbers=NULL,outcome=NULL`,
    ...[provider, leagueRef, seasonRef, row.game_ref, request.key],
    now + WEEK,
  );
  await league.feed(provider).request(
    league.guildId,
    `saved-numbers:${team}`,
    // A copy read before then does not serve.
    { ...request, cls: 0, background: true, notBefore: from },
    scope,
  );
}

/**
 * A team's numbers from its page of the season, without a name and without the number of anybody left out. Undefined:
 * the page did not parse whole, or lists too few numbers to go by.
 */
function seasonNumbers(
  sql: Sql,
  row: Asked,
  response: FeedResponse,
): Dressed | undefined {
  const { provider, league_ref: leagueRef, season_ref: seasonRef } = row;
  const source = leagueSource(provider);
  const leagueTeamRef = row.game_ref.split("/")[1];
  if (!source || !leagueTeamRef || response.status !== 200) return;
  const link = { teamId: "", provider, leagueRef, seasonRef, leagueTeamRef };
  const { batch } = source.parse(
    {
      id: `saved-numbers:${leagueTeamRef}`,
      kind: "division-stats",
      payload: { provider, leagueRef, seasonRef, leagueTeamRef },
    },
    response,
    {
      link: { ...link, zone: source.zone },
      stage: { get: () => undefined },
    },
  );
  const page = batch?.coverage.complete ? batch.division : undefined;
  if (!page) return;
  const names = withheld(sql, { provider, leagueRef });
  const excluded = leftOut(sql, provider, leagueRef);
  const { skaters = [], goalies = [] } = page;
  const out = new Set(
    [...skaters, ...goalies]
      .filter(
        (p) => excluded.has(p.playerRef) || names.has(normalizeName(p.name)),
      )
      .map((p) => p.number),
  );
  // Where two of a team wear 0, it is what the page says for no number.
  const zeros = [...skaters, ...goalies].filter((p) => p.number === 0);
  if (new Set(zeros.map((p) => p.playerRef)).size > 1) out.add(0);
  const of = (lines: { number?: number }[]) =>
    [
      ...new Set(
        lines.flatMap(({ number }) =>
          number === undefined || out.has(number) ? [] : [number],
        ),
      ),
    ].sort((a, b) => a - b);
  const found = { skaters: of(skaters), goalies: of(goalies) };
  return new Set([...found.skaters, ...found.goalies]).size >= FEWEST
    ? found
    : undefined;
}

/** The league's answer. What gives no numbers is asked again on its day. Results with new starts or names make the next run due now. */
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
    // Nothing was sent: the budget, a held page or the server's choice can be others the next day.
    if (response.refused && response.refused !== "disallowed") {
      sql.exec(
        `UPDATE hone_saved_sheets SET next_at=?,outcome='refused' WHERE ${ONE}`,
        leagueDay(Date.now()).endsAt,
        ...refs(row),
      );
      continue;
    }
    const numbers = seasonNumbers(sql, row, response);
    if (!numbers) {
      sql.exec(
        `UPDATE hone_saved_sheets SET outcome=? WHERE ${ONE}`,
        response.status === 200 ? "partial" : "refused",
        ...refs(row),
      );
      continue;
    }
    sql.exec(
      `UPDATE hone_saved_sheets SET numbers=?,next_at=?,outcome=NULL WHERE ${ONE}`,
      JSON.stringify({
        ...numbers,
        at: response.fetchedAt,
        out: whoIsOut(sql, row.provider, row.league_ref),
      }),
      Math.max(response.fetchedAt + WEEK, Date.now() + DAY),
      ...refs(row),
    );
    kv.put(CAME, (kv.get<number>(CAME) ?? 0) + 1);
    kv.put(NEXT, 0);
  }
}
