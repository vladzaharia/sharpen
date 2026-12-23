import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight, Ellipsis } from "lucide-react";
import { sideOfRink } from "../../rinks/browse";
import type { Search } from "../../router";
import { SideLink } from "../../shell/area";
import { IconButton } from "../../ui";
import { scopedSearch } from "../../workspace";
import { rulebookTarget } from "../rulebook-link";
import type { GameBack } from "../shell";
import { useRollRows } from "./attendance";
import { calendarLink, rallySelection } from "./calendar-search";
import type { ScreenProps } from "./frame";
import type { Game } from "./ops";
import type { GameStep } from "./steps";

type GameTab = GameStep | "game";
type Selection = Pick<Game, "id" | "teamId">;
export type RallyBack = GameBack & {
  to: "/apps/gameday" | "/apps/gameday/team/$view" | "/apps/gameday/$gameId";
};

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
      ...(fromCalendar && { origin: "schedule", ...rallySelection(search) }),
      tab,
    }),
  };
}

/** The rink of a game, which opens its guide beside the page. */
export function rallyPlaceLink(
  rink: string,
  /** Instead of the rink's name. */
  words = rink,
) {
  const side = sideOfRink(rink);
  if (!side) return;
  return (
    <SideLink
      side={side}
      className="rink-place-link"
      aria-label={`Rink guide, ${words}`}
    >
      {words}
    </SideLink>
  );
}

export function GameLinks({
  props,
  onOptions,
}: {
  props: ScreenProps;
  onOptions: () => void;
}) {
  const search = useSearch({ strict: false });
  const { game, guild, home } = props;
  const { ids, statusOf } = useRollRows(props);
  const here = ids.filter((id) => statusOf(id) === "here").length;
  const open = (tab: GameTab) =>
    gameLink(search, guild, game, tab, !home && search.origin === "schedule");
  return (
    <nav className="gd-game-links" aria-label="Game">
      <Link {...open(home ? "game" : "lineup")}>
        {home
          ? "Game details"
          : game.lineupEnabled === false
            ? "Replies"
            : "Full lineup"}
        <ArrowUpRight aria-hidden size={16} />
      </Link>
      <Link {...open("roll")}>
        Roll call{" "}
        {home && props.step === "roll" && ids.length ? (
          <span>
            {here}/{ids.length}
            <span className="sr-only"> here</span>
          </span>
        ) : (
          <ArrowUpRight aria-hidden size={16} />
        )}
      </Link>
      <Link {...open("after")}>
        Wrap-up <ArrowUpRight aria-hidden size={16} />
      </Link>
      <IconButton
        ref={rulebookTarget}
        label="Options"
        variant="quiet"
        onClick={onOptions}
      >
        <Ellipsis size={21} aria-hidden />
      </IconButton>
    </nav>
  );
}
