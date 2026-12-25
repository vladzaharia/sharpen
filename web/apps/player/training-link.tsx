import type { ReactNode } from "react";
import { playerPaths } from "../../../src/core/player-paths";
import { appHref } from "../../client";
import { HoneLink } from "../hone/entry";

/** The way to a team's training: in Stride a move inside it, from Home the app's own address. */
export function TrainingLink({
  team,
  guild,
  season,
  children,
  ...rest
}: {
  team: string;
  guild: string;
  season?: boolean;
  children?: ReactNode;
}) {
  return season ? (
    <HoneLink {...rest} team={team} section="hub">
      {children}
    </HoneLink>
  ) : (
    <a
      {...rest}
      href={appHref(
        `${playerPaths.hone}?${new URLSearchParams({ guild, team, section: "hub" })}`,
      )}
    >
      {children}
    </a>
  );
}
