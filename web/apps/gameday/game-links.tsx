import { Link, useSearch } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { rinkGuideFor } from "../../../src/core/rink-guides";
import type { Search } from "../../router";
import { scopedSearch } from "../../workspace";
import type { GameBack } from "../shell";
import { calendarLink, rallySelection } from "./calendar-search";
import type { Game } from "./ops";
import type { GameStep } from "./steps";

type GameTab = GameStep | "game" | "rink";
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
      label: origin === "season" ? "Season" : "Players",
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

type Venue = {
  guild: string;
  teamId: string;
  game: { id: string; rink: string };
  origin: "hero" | "list" | "calendar";
  /** Instead of the rink's name. */
  words?: string;
};

// The next game can occur twice on Home. Only restore the link we left.
let returning: string | undefined;

function VenueLink({ guild, teamId, game, origin, words }: Venue) {
  const search = useSearch({ strict: false });
  const link = gameLink(
    search,
    guild,
    { id: game.id, teamId },
    "rink",
    origin === "calendar",
  );
  const ref = useRef<HTMLAnchorElement>(null);
  const target = JSON.stringify([guild, teamId, game.id, origin]);
  useEffect(() => {
    if (returning !== target) return;
    returning = undefined;
    if (document.activeElement === document.body) ref.current?.focus();
  }, [target]);
  return (
    <Link
      {...link}
      ref={ref}
      className="rink-place-link"
      aria-label={`Rink guide, ${words ?? game.rink}`}
      search={{
        ...link.search,
        entry: "venue",
        // Back opens the game again.
        ...(origin === "calendar" && { replyGame: game.id }),
      }}
      onClick={(event) => {
        if (
          origin !== "calendar" &&
          !event.button &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.shiftKey
        )
          returning = target;
      }}
    >
      {words ?? game.rink}
    </Link>
  );
}

export function rallyPlaceLink(
  guild: string,
  teamId: string,
  game: Venue["game"],
  origin: Venue["origin"],
  words?: string,
) {
  if (!rinkGuideFor(game.rink)) return;
  return (
    <VenueLink
      guild={guild}
      teamId={teamId}
      game={game}
      origin={origin}
      words={words}
    />
  );
}
