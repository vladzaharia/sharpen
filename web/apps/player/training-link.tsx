import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { moduleOn } from "../../../src/core/module-registry";
import { playerPaths } from "../../../src/core/player-paths";
import { appHref } from "../../client";
import { useWorkspace } from "../../workspace";
import { HoneLink } from "../hone/entry";
import { clubSearch } from "./shared";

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

/** The same way to a team's own page; where the server keeps no teams, to its training. */
export function TeamLink({
  team,
  guild,
  season,
  children,
}: {
  team: string;
  guild: string;
  season?: boolean;
  children?: ReactNode;
}) {
  if (!moduleOn(useWorkspace(), "team"))
    return (
      <TrainingLink team={team} guild={guild} season={season}>
        {children}
      </TrainingLink>
    );
  return season ? (
    <Link
      to={playerPaths.profile}
      search={clubSearch(guild, { view: "team", team })}
    >
      {children}
    </Link>
  ) : (
    <a
      href={appHref(
        `${playerPaths.profile}?${new URLSearchParams({ guild, view: "team", team })}`,
      )}
    >
      {children}
    </a>
  );
}
