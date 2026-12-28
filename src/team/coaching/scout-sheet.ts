// Who dressed for both teams of a league game, as numbers alone. The registry says which page holds it and reads it;
// names are dropped here, as the page arrives. The caller sends the request and keeps nothing of the answer.
import type {
  FeedRequest,
  FeedResponse,
  LeagueSheetRecord,
  Scope,
  Side,
} from "../league/provider";
import { leagueSource, type SourceLink } from "../league/source";
import type { TeamSheet } from "./scout-side";

export type ScoutSheet = Record<Side, TeamSheet>;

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

/** Both teams' numbers from the answer to `scoutSheetRequest`. Null: no sheet, or one that did not parse whole. */
export function scoutSheetNumbers(
  provider: string,
  gameRef: string,
  response: FeedResponse,
): ScoutSheet | null {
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
    const { dressed } = sheet.compose(gameRef, staged);
    return { home: teamOf(dressed, "home"), away: teamOf(dressed, "away") };
  } catch {
    return null;
  }
}
