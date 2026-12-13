import { Link, useParams, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";
import { moduleOn } from "../../../src/core/module-registry";
import { playerPaths } from "../../routes";
import { scopedSearch, useWorkspace } from "../../workspace";
import { type GameOrigin, gameDestination } from "./game-search";

/** Remember the row across either the header link or browser Back. A fresh
 * game page also seeds the target, so a reload preserves keyboard navigation. */
let returning: { guild: string; to: string; gameId: string } | undefined;

export function useGameBack(gameId?: string) {
  const scope = useWorkspace();
  const { guild } = scope;
  const current = useSearch({ strict: false });
  const destination = gameDestination(
    current.origin === "sharpening" && !moduleOn(scope, "sharpening")
      ? { origin: "home" }
      : current,
  );
  const { to } = destination;
  useEffect(() => {
    if (!gameId || to === playerPaths.schedule) return;
    returning = undefined;
    return () => {
      returning = { guild, to, gameId };
    };
  }, [guild, to, gameId]);
  return {
    ...destination,
    search: scopedSearch(current, guild, destination.search),
    replace: true,
  };
}

export function GameDetailsLink({
  origin,
  gameId,
  children,
  className,
  guide,
}: {
  origin: GameOrigin;
  gameId: string;
  children: ReactNode;
  className?: string;
  guide?: boolean;
}) {
  const { guild } = useWorkspace();
  const { personId } = useParams({ strict: false });
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (
      !returning ||
      returning.guild !== guild ||
      returning.gameId !== gameId ||
      returning.to !==
        (origin === "profile" && personId
          ? playerPaths.person
          : playerPaths[origin])
    )
      return;
    returning = undefined;
    if (document.activeElement === document.body) link.current?.focus();
  }, [origin, personId, gameId, guild]);
  return (
    <Link
      ref={link}
      data-tour={guide ? "player-game-details" : undefined}
      className={className}
      to={playerPaths.game}
      params={{ gameId }}
      search={(current) => {
        const destination = gameDestination({
          ...current,
          origin,
          person: personId,
        });
        return scopedSearch(current, guild, {
          origin,
          ...destination.search,
          person: destination.params?.personId,
        });
      }}
    >
      {children}
    </Link>
  );
}
