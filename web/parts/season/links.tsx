import { Link } from "@tanstack/react-router";
import {
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
} from "react";
import type { PlayerGameRow } from "../../apps/player/api";
import { GameDetailsLink } from "../../apps/player/game-link";
import type { GameOrigin } from "../../apps/player/game-search";
import { clubSearch } from "../../apps/player/shared";
import { playerPaths } from "../../routes";
import { useWorkspace } from "../../workspace";

/** A list row draws itself over the link it is given, so every link takes the rest of its props. */
type Rest = { className?: string; children?: ReactNode };
export type SeasonLinks = {
  /** A game with its details. */
  Game: ComponentType<{ origin: GameOrigin; gameId: string } & Rest>;
  /** A player of the team. */
  Person: ComponentType<{ line: { personId: string; mine?: boolean } } & Rest>;
  /** The day of a game to come, in the calendar. */
  Day: ComponentType<{ game: PlayerGameRow; day: string } & Rest>;
  /** The team's games to come. */
  Calendar: ComponentType<Rest>;
};

const stride: SeasonLinks = {
  Game: ({ children, ...link }) => (
    <GameDetailsLink {...link}>{children ?? null}</GameDetailsLink>
  ),
  Person: ({ line, ...rest }) => {
    const { guild } = useWorkspace();
    return (
      <Link
        {...rest}
        to={line.mine ? playerPaths.profile : playerPaths.person}
        params={line.mine ? {} : { personId: line.personId }}
        search={clubSearch(guild)}
      />
    );
  },
  Day: ({ game, day, ...rest }) => {
    const { guild } = useWorkspace();
    return (
      <Link
        {...rest}
        to={playerPaths.schedule}
        search={clubSearch(guild, { day, replyGame: game.id })}
      />
    );
  },
  Calendar: (rest) => {
    const { guild } = useWorkspace();
    return (
      <Link {...rest} to={playerPaths.schedule} search={clubSearch(guild)} />
    );
  },
};

const Links = createContext(stride);
/** Where the season leads, in an app that has its own pages for it. */
export const SeasonLinksProvider = Links.Provider;
export const useSeasonLinks = () => useContext(Links);
