// The sweater numbers both teams of a league game dressed, sent with its film. Asked once, as the job starts, and never
// waited for. Storage holds only which job asked about which game, until the answer comes or the job ends: the
// numbers go straight to the job's runner.
import type { Core } from "../../core/module";
import { hiddenSql } from "../league/hidden";
import { effectiveScope } from "../league/jobs";
import type { FeedResponse } from "../league/provider";
import { leagueSource, type SourceLink, stageKey } from "../league/source";
import { normalizeName } from "../league/util";
import { runner } from "./jobs";
import {
  type FilmSheets,
  filmSheets,
  scoutSheetRequest,
  wholeSheets,
} from "./scout-sheet";

type Sql = Pick<SqlStorage, "exec">;
type Ticket = { guildId: string; teamId: string; id: string };
type Game = { link: SourceLink; gameRef: string };
type Asked = Game & { ticket: Ticket };

export const isReserved = (sql: Sql, t: Ticket) =>
  sql
    .exec(
      "SELECT 1 FROM hone_jobs WHERE id=? AND team_id=? AND state='reserved'",
      t.id,
      t.teamId,
    )
    .toArray().length > 0;

/** A scouted game's key as `leagueId` writes it. */
function scouted(teamId: string, key: string): Game | null {
  let parts: unknown;
  try {
    parts = JSON.parse(key);
  } catch {
    return null;
  }
  if (!Array.isArray(parts) || parts.length !== 4) return null;
  const [provider, leagueRef, seasonRef, gameRef] = parts.map(String);
  if (!provider || !leagueRef || !seasonRef || !gameRef) return null;
  return {
    link: { teamId, provider, leagueRef, seasonRef, leagueTeamRef: "" },
    gameRef,
  };
}

/** The league game a job's film shows. Sessions, scrimmages, practices and second cameras are none. */
function leagueGame(sql: Sql, t: Ticket): Game | null {
  const [job] = sql
    .exec<{ key: string | null }>(
      `SELECT request->>'$.fixture.key' key FROM hone_jobs WHERE id=? AND team_id=? AND kind IN ('game','playoff')
       AND request->>'$.sessionId' IS NULL AND request->>'$.cameraSession' IS NULL
       AND request->>'$.goalieCamera' IS NULL`,
      t.id,
      t.teamId,
    )
    .toArray();
  if (!job) return null;
  if (job.key) return scouted(t.teamId, job.key);
  const [own] = sql
    .exec<SourceLink & { gameRef: string }>(
      `SELECT g.team_id teamId,g.provider,g.league_ref leagueRef,l.season_ref seasonRef,
         l.league_team_ref leagueTeamRef,g.game_ref gameRef
       FROM hone_jobs j JOIN games g ON g.id=j.game_id JOIN team_league_links l
         ON l.team_id=g.team_id AND l.provider=g.provider AND l.league_ref=g.league_ref
         AND (g.season_ref IS NULL OR l.season_ref=g.season_ref)
       WHERE j.id=? AND g.kind IN ('game','playoff') AND g.game_ref IS NOT NULL LIMIT 1`,
      t.id,
    )
    .toArray();
  if (!own) return null;
  const { gameRef, ...link } = own;
  return { link, gameRef };
}

export async function askJobSheets(core: Core, ticket: Ticket) {
  const { storage, league } = core;
  if (!league) return;
  const game = leagueGame(storage.sql, ticket);
  if (!game || !leagueSource(game.link.provider)) return;
  const scope = effectiveScope(core, league.fetch);
  const request = await scoutSheetRequest(game.link, game.gameRef, {
    scope,
    guildId: ticket.guildId,
  });
  if (!request) return;
  // In one statement: a job that ended while the request was made keeps no row.
  storage.sql.exec(
    `INSERT OR REPLACE INTO hone_sheet_asks(job,key,ask)
     SELECT id,?,? FROM hone_jobs WHERE id=? AND state IN ('reserved','running')`,
    request.key,
    JSON.stringify({ ...game, ticket } satisfies Asked),
    ticket.id,
  );
  await league
    .feed(game.link.provider)
    .request(
      ticket.guildId,
      `hone-sheets:${ticket.id}`,
      { ...request, cls: 3 },
      scope,
    );
}

/** Names of the league's players who are shown to nobody. */
export const withheld = (
  sql: Sql,
  { provider, leagueRef }: Pick<SourceLink, "provider" | "leagueRef">,
) =>
  new Set(
    sql
      .exec<{ name: string }>(
        `SELECT p.name FROM league_players p WHERE p.provider=? AND p.league_ref=?
         AND ${hiddenSql(sql, "p.provider", "p.league_ref", "p.player_ref")}`,
        provider,
        leagueRef,
      )
      .toArray()
      .map((row) => normalizeName(row.name)),
  );

/** The same for a film that is read again, from the pages this server has of the game. The league is not asked. */
export function storedSheets(
  { sql, kv }: Pick<DurableObjectStorage, "sql" | "kv">,
  ticket: Ticket,
): FilmSheets | null {
  const game = leagueGame(sql, ticket);
  if (!game) return null;
  const { link, gameRef } = game;
  const key = stageKey(link.provider, link.leagueRef, gameRef);
  const staged = key && kv.get<object>(key);
  const sheet =
    staged && leagueSource(link.provider)?.sheet?.compose(gameRef, staged);
  // On older pages only the statistics tell that the league left somebody out.
  if (!sheet || !sheet.sections.stats) return null;
  return wholeSheets(sheet, withheld(sql, link));
}

/** The first answer for a game settles it, whatever it says. */
export function jobSheetsResponse(core: Core, response: FeedResponse) {
  const { storage, env } = core;
  const asked = storage.sql
    .exec<{ ask: string }>(
      "DELETE FROM hone_sheet_asks WHERE key=? RETURNING ask",
      response.key,
    )
    .toArray()
    .map((row) => JSON.parse(row.ask) as Asked);
  if (!env || response.status !== 200 || response.refused) return;
  for (const { link, gameRef, ticket } of asked) {
    const sheets = filmSheets(
      link.provider,
      gameRef,
      response,
      withheld(storage.sql, link),
    );
    if (sheets)
      void runner(env, ticket)
        .takeSheets(sheets)
        // Without them the film is read all the same.
        .then(undefined, () => {});
  }
}
