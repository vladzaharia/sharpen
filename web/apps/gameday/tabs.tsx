import { Link } from "@tanstack/react-router";
import { SlidersHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { clock } from "../../team/format";
import { Button, InFlight } from "../../ui";
import type { Op } from "../queue-store";
import { AppShell } from "../shell";
import { gameTitle, type Held } from "./gameday";
import type { DirectPayload, Game, Payload } from "./ops";

export type GameTab = "roll" | "lineup" | "after";
const TABS: [GameTab, string][] = [
  ["roll", "Roll call"],
  ["lineup", "Lineup"],
  ["after", "After"],
];

/** The tab bar under the app header; the page below it makes room with `.game-tabs ~ .app`. */
export function GameTabs({
  tab,
  onTab,
}: {
  tab: GameTab;
  onTab: (tab: GameTab) => void;
}) {
  return (
    <nav className="game-tabs" aria-label="Game Day">
      <div role="tablist">
        {TABS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            id={`game-tab-${value}`}
            aria-selected={tab === value}
            onClick={() => onTab(value)}
          >
            {label}
          </button>
        ))}
      </div>
    </nav>
  );
}

export type ScreenProps = {
  game: Game;
  guild: string;
  online: boolean;
  ops: Op[];
  pending: { id: string; payload: Payload }[];
  held: Held | null;
  send: (payload: Payload) => Promise<void>;
  direct: (payload: DirectPayload) => Promise<unknown>;
  discard: () => Promise<void>;
  change: { to: "/apps/gameday"; search: Record<string, string | undefined> };
  signIn: string;
};

/** What is waiting to be saved, in the dock of every tab. */
export function SyncStatus({
  online,
  ops,
  held,
  discard,
  signIn,
}: Pick<ScreenProps, "online" | "ops" | "held" | "discard" | "signIn">) {
  const queued = ops.length;
  if (!online)
    return (
      <p className="scanner-status scanner-status--warning" role="status">
        Offline{queued ? ` · ${queued} not saved` : ""}
      </p>
    );
  if (!queued) return null;
  return held ? (
    <p className="scanner-status scanner-status--warning" role="alert">
      {held.message}
      {held.signedOut ? (
        <a className="button button--secondary" href={signIn}>
          Sign in
        </a>
      ) : (
        <Button onClick={() => void discard()}>Discard</Button>
      )}
    </p>
  ) : (
    <p className="scanner-status">
      <InFlight>Saving…</InFlight>
    </p>
  );
}

/** The frame the Lineup and After tabs share: header, game line, dock and Options. */
export function GameFrame({
  game,
  change,
  status,
  actions,
  children,
  layers,
}: {
  game: Game;
  change: ScreenProps["change"];
  status: ReactNode;
  actions: ReactNode;
  children: ReactNode;
  layers?: ReactNode;
}) {
  const [options, setOptions] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  // The dock grows with an alert; the list keeps clear of it.
  useEffect(() => {
    const dock = page.current?.parentElement?.querySelector(".app-dock");
    if (!dock) return;
    const syncDock = () =>
      page.current?.style.setProperty(
        "--dock-space",
        `${dock.getBoundingClientRect().height}px`,
      );
    syncDock();
    const watch = new ResizeObserver(syncDock);
    watch.observe(dock);
    return () => watch.disconnect();
  }, []);
  return (
    <AppShell
      app="gameday"
      title="Game Day"
      label="Game Day"
      brand
      dock={
        <>
          {status}
          <div className="scan-footer">
            <div className="scan-primary">{actions}</div>
            <Button onClick={() => setOptions(true)}>
              <SlidersHorizontal size={17} aria-hidden /> Options
            </Button>
          </div>
        </>
      }
      options={
        options
          ? {
              title: "Options",
              onClose: () => setOptions(false),
              children: (
                <>
                  <p className="game-line">{gameTitle(game)}</p>
                  <Link className="button button--secondary" {...change}>
                    Change game
                  </Link>
                </>
              ),
            }
          : undefined
      }
    >
      <div className="app-page game-page" ref={page}>
        <div className="game-body">
          <header className="game-header">
            <h2>{gameTitle(game)}</h2>
            <p>
              {clock(game.startsAt, game.timeZone)}
              {game.rink ? ` · ${game.rink}` : ""}
            </p>
          </header>
          {children}
        </div>
      </div>
      {layers}
    </AppShell>
  );
}
