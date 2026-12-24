import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";
import type { Paint } from "../../../packages/ui/src/paint";
import { SEASON } from "../../../src/copy";
import type { SeasonLinks } from "../../parts/season/links";
import {
  SeasonSwitch,
  type SeasonTabsProps,
} from "../../parts/season/season-switch";
import { SEASON_VIEWS } from "../../parts/season/top";
import { scopedSearch, useWorkspace } from "../../workspace";
import { calendarLink } from "./calendar-search";
import { gameLink } from "./game-links";

/** Results of every season. Leaders are always of one. */
export const ALL_SEASONS = "all";

export type RallySeasonView = "results" | "leaders" | "team";

/** Results, Leaders and Team. The team is the page of the players. */
export function useSeasonTabs(
  value: RallySeasonView,
): SeasonTabsProps<RallySeasonView> {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  return {
    label: SEASON,
    options: SEASON_VIEWS,
    value,
    onChange: (next) =>
      void navigate({
        to: "/apps/gameday/team/$view",
        params: { view: next === "team" ? "players" : "season" },
        search: scopedSearch(search, guild, {
          team: search.team,
          ...(next === "leaders" && { segment: next }),
          // Leaders and results are of the season chosen.
          ...(next !== "team" &&
            search.season &&
            search.season !== ALL_SEASONS && { season: search.season }),
        }),
        resetScroll: false,
      }),
  };
}

export function SeasonTabs({
  value,
  paint,
  line,
  action,
}: {
  value: RallySeasonView;
  paint?: Paint;
  line?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <SeasonSwitch
      {...useSeasonTabs(value)}
      paint={paint}
      line={line}
      action={action}
    />
  );
}

function Game({
  gameId,
  origin,
  ...rest
}: ComponentProps<SeasonLinks["Game"]>) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  // Back from the game leads to the page it was opened on.
  const from =
    origin === "profile"
      ? { origin: "players", back: search.player }
      : { ...search, origin: "season" };
  return (
    <Link
      {...rest}
      {...gameLink(
        from,
        guild,
        { id: gameId, teamId: search.team ?? "" },
        "game",
      )}
    />
  );
}

function Person({ line, ...rest }: ComponentProps<SeasonLinks["Person"]>) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      {...rest}
      to="/apps/gameday/team/$view"
      params={{ view: "players" }}
      search={scopedSearch(search, guild, {
        team: search.team,
        player: line.personId,
      })}
    />
  );
}

function Day({ game, day, ...rest }: ComponentProps<SeasonLinks["Day"]>) {
  const { guild } = useWorkspace();
  const link = calendarLink({}, guild, game.teamId);
  return (
    <Link
      {...rest}
      {...link}
      search={{ ...link.search, day, replyGame: game.id }}
    />
  );
}

function Calendar(rest: ComponentProps<SeasonLinks["Calendar"]>) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return <Link {...rest} {...calendarLink({}, guild, search.team)} />;
}

/** The season leads to Rally's own pages of a game, a player and a day. */
export const rallySeasonLinks: SeasonLinks = {
  Game,
  Person,
  Day,
  Calendar,
};
