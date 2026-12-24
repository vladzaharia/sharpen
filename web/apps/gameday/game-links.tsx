import { SEASON } from "../../../src/copy";
import { sideOfRink } from "../../rinks/browse";
import type { Search } from "../../router";
import { SideLink } from "../../shell/area";
import { scopedSearch } from "../../workspace";
import type { GameBack } from "../shell";
import { calendarLink, rallySelection } from "./calendar-search";
import type { Game } from "./ops";
import type { GameStep } from "./steps";

type GameTab = GameStep | "game";
type Selection = Pick<Game, "id" | "teamId">;
export type RallyBack = GameBack & {
  to: "/apps/gameday" | "/apps/gameday/team/$view" | "/apps/gameday/$gameId";
};

/** The page of the season a game was opened on. */
function openedOn({ origin, segment, season, back }: Search): {
  origin?: "season" | "players";
  segment?: string;
  season?: string;
  back?: string;
} {
  if (origin === "season") return { origin, segment, season };
  return origin === "players" ? { origin, back } : {};
}

export function gameBack(
  search: Search,
  guild: string,
  team?: string,
  gameId?: string,
): RallyBack {
  if (team && search.origin === "schedule") {
    const link = calendarLink(search, guild, team);
    return {
      ...link,
      search:
        gameId && gameId === search.replyGame
          ? { ...link.search, replyGame: gameId }
          : link.search,
      replace: true,
      label: "Calendar",
    };
  }
  const { origin, back, ...season } = openedOn(search);
  if (team && origin)
    return {
      to: "/apps/gameday/team/$view",
      params: { view: origin },
      search: scopedSearch(search, guild, {
        team,
        ...season,
        ...(back && { player: back }),
      }),
      replace: true,
      label: origin === "season" ? SEASON : "Players",
    };
  return { to: "/apps/gameday", search: scopedSearch(search, guild, { team }) };
}

export function gameLink(
  search: Search,
  guild: string,
  game: Selection,
  tab: GameTab,
  fromCalendar = search.origin === "schedule",
) {
  return {
    to: "/apps/gameday/$gameId" as const,
    params: { gameId: game.id },
    search: scopedSearch(search, guild, {
      team: game.teamId,
      ...(fromCalendar
        ? { origin: "schedule", ...rallySelection(search) }
        : openedOn(search)),
      tab,
    }),
  };
}

/** The rink of a game, which opens its guide beside the page. */
export function rallyPlaceLink(
  rink: string,
  /** Instead of the rink's name. */
  words = rink,
  className = "rink-place-link",
) {
  const side = sideOfRink(rink);
  if (!side) return;
  return (
    <SideLink
      side={side}
      className={className}
      aria-label={`Rink guide, ${words}`}
    >
      {words}
    </SideLink>
  );
}
