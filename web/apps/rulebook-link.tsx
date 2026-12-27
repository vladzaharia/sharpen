import {
  Link,
  useLocation,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { BookOpen } from "lucide-react";
import { type ReactNode, useLayoutEffect } from "react";
import { RULEBOOK } from "../../src/copy";
import type { Search } from "../router";
import { playerPaths } from "../routes";
import { scopedSearch, useWorkspace } from "../workspace";
import { gameDestination } from "./player/game-search";
import type { GameBack } from "./shell";

declare module "@tanstack/react-router" {
  interface HistoryState {
    rulebookFrom?: {
      guild: string;
      team?: string;
      path: string;
      game: boolean;
      gameId?: string;
      search: Search;
    };
  }
}

// Both browser Back and the header link can return to a page whose controls
// mount after a read. Only the matching visit may take back keyboard focus.
let returning: { href: string; game: boolean } | undefined;
function takeBack(node: HTMLElement | null, game: boolean) {
  // Next holds the link of its game under the Settings that open over it.
  if (!node || returning?.href !== location.href || returning.game !== game)
    return;
  returning = undefined;
  // A task or a sheet around it gives the focus later, and looks for this.
  node.setAttribute("data-landing", "");
  // The frame gives an arriving page to its heading; the way back still wins.
  if (document.activeElement?.matches("body, h1")) node.focus();
}

const gameTarget = (node: HTMLElement | null) => takeBack(node, true);
const settingsTarget = (node: HTMLElement | null) => takeBack(node, false);

/** The private game context belongs to this visit, never the shared link.
 * A team denotes Rally. Stride's published books are server-wide. */
export function RulebookLink({
  team,
  game = false,
  className = "button button--secondary rulebook-link",
  children = (
    <>
      <BookOpen size={18} aria-hidden />
      {RULEBOOK}
    </>
  ),
  ...props
}: {
  team?: string;
  game?: boolean;
  /** A row that opens gives the link its own look and name. */
  className?: string;
  children?: ReactNode;
}) {
  const { guild } = useWorkspace();
  const current = useSearch({ strict: false });
  const { gameId } = useParams({ strict: false });
  const previous = gameDestination(current);
  const origin: Search = {
    origin: current.origin,
    ...previous.search,
    person: previous.params?.personId,
  };
  // The link stands among the game's Details, which the way back opens again.
  if (!team && current.detail === "details") origin.detail = current.detail;
  const from = {
    guild,
    team,
    path: location.pathname,
    game,
    gameId,
    search: game && gameId ? origin : {},
  };
  const destination = team
    ? { to: "/apps/gameday/team/$view" as const, params: { view: "rules" } }
    : { to: playerPaths.rules };
  return (
    <Link
      {...props}
      {...destination}
      ref={game ? gameTarget : settingsTarget}
      state={{ rulebookFrom: from }}
      search={scopedSearch(current, guild, team ? { team } : {})}
      className={className}
      title={RULEBOOK}
    >
      {children}
    </Link>
  );
}

/** Rebuild an in-app destination from a known route, never a return URL.
 * Opened from the menu, a search or a shared link, it has none. */
export function useRulebookBack(
  active: boolean,
  team?: string,
): GameBack | undefined {
  const { guild } = useWorkspace();
  const current = useSearch({ strict: false });
  const saved = useLocation({ select: (l) => l.state.rulebookFrom });
  const from =
    active && saved?.guild === guild && saved.team === team ? saved : undefined;
  useLayoutEffect(() => {
    if (!from) return;
    returning = undefined;
    return () => {
      if (location.pathname === from.path)
        returning = { href: location.href, game: from.game };
    };
  }, [from]);
  if (!from) return;
  const scope = scopedSearch(current, guild, team ? { team } : {});
  if (from.game && from.gameId)
    return {
      to: playerPaths.game,
      params: { gameId: from.gameId },
      search: { ...from.search, ...scope },
      label: "Game details",
      replace: true,
    };
  const back = {
    label: "Settings",
    search: { ...scope, side: "settings" },
    replace: true,
  };
  return team
    ? { ...back, to: "/apps/gameday" }
    : { ...back, to: playerPaths.home };
}
