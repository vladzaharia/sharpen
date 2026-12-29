// Who dressed for both teams of a league game, as numbers alone. The registry says which page holds it and reads it;
// names are dropped here, as the page arrives. The caller sends the request and keeps nothing of the answer.
import type { Core } from "../../core/module";
import type {
  FeedRequest,
  FeedResponse,
  LeagueSheetRecord,
  Scope,
  Side,
} from "../league/provider";
import { leagueSource, type SourceLink } from "../league/source";
import { normalizeName } from "../league/util";
import { type TeamSheet, WHOLE } from "./scout-side";

/** Where the server keeps who waits for the page of a sheet. */
export const sheetAskKey = (key: string) => `hone-scout:sheet:${key}`;

/** Whether anybody still waits for a page asked of the league: it is then not taken out of the queue. */
export const pageAwaited = ({ sql, kv }: Core["storage"], key: string) =>
  sql
    .exec(
      `SELECT 1 FROM league_jobs WHERE request_key=? AND state IN ('due','waiting')
       UNION ALL SELECT 1 FROM hone_sheet_asks WHERE key=?
       UNION ALL SELECT 1 FROM hone_saved_sheets WHERE key=? AND numbers IS NULL AND outcome IS NULL`,
      key,
      key,
      key,
    )
    .toArray().length > 0 || kv.get(sheetAskKey(key)) !== undefined;

export type ScoutSheet = Record<Side, TeamSheet>;
/** What goes out with a film: two teams, their order without meaning. */
export type FilmSheets = [TeamSheet, TeamSheet];

/** The one page that names who dressed. Null: this source has no sheets, or the server may not read them. */
export async function scoutSheetRequest(
  link: SourceLink,
  gameRef: string,
  ctx: { scope: Scope; guildId: string },
): Promise<FeedRequest | null> {
  const source = leagueSource(link.provider);
  if (ctx.scope === "off" || !source?.scopes[ctx.scope]?.includes("sheet"))
    return null;
  return source.request(
    {
      id: `scout-sheet:${gameRef}`,
      kind: "game-sheet",
      payload: { ...link, gameRef, page: "scoresheet" },
    },
    { ...ctx, secret: async () => null },
  );
}

/** A team's numbers. A line without a number of one or two digits says nothing. */
function teamOf(dressed: LeagueSheetRecord["dressed"], side: Side): TeamSheet {
  const of = (goalie: boolean) =>
    dressed
      .filter(
        (d) =>
          d.side === side && d.goalie === goalie && /^\d{1,2}$/.test(d.number),
      )
      .map((d) => Number(d.number));
  return { skaters: of(false), goalies: of(true) };
}

function sheetOf(
  provider: string,
  gameRef: string,
  response: FeedResponse,
): LeagueSheetRecord | null {
  const sheet = leagueSource(provider)?.sheet;
  if (!sheet || response.status !== 200) return null;
  try {
    const { staged } = sheet.stage({
      staged: {},
      page: "scoresheet",
      body: response.body,
      round: "scout",
      sides: { home: "", away: "" },
    });
    return sheet.compose(gameRef, staged);
  } catch {
    return null;
  }
}

/** Both teams' numbers from the answer to `scoutSheetRequest`. Null: no sheet, or one that did not parse whole. */
export function scoutSheetNumbers(
  provider: string,
  gameRef: string,
  response: FeedResponse,
): ScoutSheet | null {
  const dressed = sheetOf(provider, gameRef, response)?.dressed;
  return dressed
    ? { home: teamOf(dressed, "home"), away: teamOf(dressed, "away") }
    : null;
}

/** The numbers a film may carry, from the page that names who dressed. */
export function filmSheets(
  provider: string,
  gameRef: string,
  response: FeedResponse,
  withheld: ReadonlySet<string>,
): FilmSheets | null {
  const sheet = sheetOf(provider, gameRef, response);
  return sheet && wholeSheets(sheet, withheld);
}

/**
 * Null unless both teams have a whole sheet, every line has a number of one or two digits, and nobody is left out or
 * goes by a name in `withheld` (normalized). Who is only in the statistics was left out, on a page that does not say so.
 */
export function wholeSheets(
  sheet: LeagueSheetRecord,
  withheld: ReadonlySet<string>,
): FilmSheets | null {
  const lines = [...sheet.dressed, ...sheet.players, ...sheet.goalies];
  const listed = new Set(
    sheet.dressed.map((d) => `${d.side}${Number(d.number)}`),
  );
  if (
    sheet.leftOut ||
    lines.some(
      (l) =>
        !/^\d{1,2}$/.test(l.number) ||
        withheld.has(normalizeName(l.name)) ||
        !listed.has(`${l.side}${Number(l.number)}`),
    )
  )
    return null;
  const teams: FilmSheets = [
    teamOf(sheet.dressed, "home"),
    teamOf(sheet.dressed, "away"),
  ];
  return teams.every(
    ({ skaters, goalies }) =>
      new Set([...skaters, ...goalies]).size >= WHOLE &&
      skaters.length <= 30 &&
      goalies.length <= 4,
  )
    ? teams
    : null;
}
