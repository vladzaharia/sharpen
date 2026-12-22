import { Link, useParams, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";
import { moduleOn } from "../../../src/core/module-registry";
import { rinkGuideFor } from "../../../src/core/rink-guides";
import { playerPaths } from "../../routes";
import { scopedSearch, useWorkspace } from "../../workspace";
import type { PlayerGameRow } from "./api";
import { type GameOrigin, gameDestination } from "./game-search";

/** Remember the row across either the header link or browser Back. A fresh
 * game page also seeds the target, so a reload preserves keyboard navigation. */
let returning:
  | { guild: string; to: string; gameId: string; venue: boolean }
  | undefined;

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
  const venue = current.tab === "rink" && current.entry === "venue";
  useEffect(() => {
    if (!gameId || to === playerPaths.schedule) return;
    returning = undefined;
    return () => {
      returning = { guild, to, gameId, venue };
    };
  }, [guild, to, gameId, venue]);
  return {
    ...destination,
    search: scopedSearch(current, guild, {
      ...destination.search,
      ...(venue &&
        gameId &&
        current.replyGame === gameId && { replyGame: gameId }),
    }),
    replace: true,
  };
}

export function GameDetailsLink({
  origin,
  gameId,
  children,
  className,
  guide,
  venue = false,
}: {
  origin: GameOrigin;
  gameId: string;
  children: ReactNode;
  className?: string;
  guide?: boolean;
  venue?: boolean;
}) {
  const { guild } = useWorkspace();
  const { personId } = useParams({ strict: false });
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (
      !returning ||
      returning.guild !== guild ||
      returning.gameId !== gameId ||
      returning.venue !== venue ||
      returning.to !==
        (origin === "profile" && personId
          ? playerPaths.person
          : playerPaths[origin])
    )
      return;
    returning = undefined;
    // The frame gives an arriving page's heading the focus before its rows are read.
    const held = document.activeElement;
    if (held === document.body || held?.id === "shell-heading")
      link.current?.focus();
  }, [origin, personId, gameId, guild, venue]);
  return (
    <Link
      ref={link}
      data-tour={guide ? "player-game-details" : undefined}
      className={className ?? (venue ? "rink-place-link" : undefined)}
      aria-label={
        venue && typeof children === "string"
          ? `Rink guide, ${children}`
          : undefined
      }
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
          ...(venue && { tab: "rink", entry: "venue" }),
          ...(venue && current.replyGame === gameId && { replyGame: gameId }),
        });
      }}
    >
      {children}
    </Link>
  );
}

/** Resolve only the venue. Never put the private place line in a URL. */
export function gamePlaceLink(
  row: Pick<PlayerGameRow, "id" | "rink"> & { place?: string },
  origin: GameOrigin,
  label = row.place || row.rink,
) {
  if (!label || !rinkGuideFor(row.rink)) return;
  const rink = row.rink?.trim();
  const prefix = rink && `${rink} · `;
  const room =
    prefix && label.startsWith(prefix) ? label.slice(prefix.length) : null;
  const link = (
    <GameDetailsLink origin={origin} gameId={row.id} venue>
      {room ? rink : label}
    </GameDetailsLink>
  );
  return room ? (
    <span className="player-game-place">
      {link}
      <span>{room}</span>
    </span>
  ) : (
    link
  );
}
