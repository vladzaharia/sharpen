import { Link } from "@tanstack/react-router";
import { SlidersHorizontal } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { placeWords } from "../../../src/copy";
import { clock } from "../../team/format";
import { Button, InFlight } from "../../ui";
import type { Op } from "../queue-store";
import { AppShell } from "../shell";
import { useGameActions } from "./game-actions";
import { gameTitle, type Held } from "./gameday";
import type {
  Conflict,
  Game,
  GamePayload,
  Live,
  Payload,
  RosterPayload,
} from "./ops";
import { ConflictLine, ConflictReview } from "./review";

export type GameTab = "lineup" | "roll" | "after";
const TABS: [GameTab, string][] = [
  ["lineup", "Lineup"],
  ["roll", "Roll call"],
  ["after", "After"],
];
export const isGameTab = (value: unknown): value is GameTab =>
  TABS.some(([tab]) => tab === value);

const MINUTE = 60;
/** Lineup until 90 minutes before the start, Roll call until the game ends, then After. */
export function defaultTab(
  game: { startsAt: number; endsAt?: unknown },
  nowMs: number,
): GameTab {
  const now = nowMs / 1000;
  if (now < game.startsAt - 90 * MINUTE) return "lineup";
  const ends =
    typeof game.endsAt === "number" ? game.endsAt : game.startsAt + 90 * MINUTE;
  return now < ends ? "roll" : "after";
}

export const PANEL_ID = "game-panel";
export const panelProps = (tab: GameTab) => ({
  id: PANEL_ID,
  role: "tabpanel",
  "aria-labelledby": `game-tab-${tab}`,
});

/** The tabs at the top of the page; arrow keys move between them. */
export function GameTabs({
  tab,
  onTab,
}: {
  tab: GameTab;
  onTab: (tab: GameTab) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const onKey = (event: KeyboardEvent) => {
    const at = TABS.findIndex(([value]) => value === tab);
    const next =
      event.key === "ArrowRight"
        ? (at + 1) % TABS.length
        : event.key === "ArrowLeft"
          ? (at + TABS.length - 1) % TABS.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? TABS.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    const value = TABS[next]?.[0] as GameTab;
    onTab(value);
    list.current
      ?.querySelector<HTMLButtonElement>(`#game-tab-${value}`)
      ?.focus();
  };
  return (
    <div
      className="game-tabs"
      role="tablist"
      aria-label="Game Day"
      ref={list}
      onKeyDown={onKey}
    >
      {TABS.map(([value, label]) => (
        <button
          key={value}
          type="button"
          role="tab"
          id={`game-tab-${value}`}
          aria-selected={tab === value}
          aria-controls={PANEL_ID}
          tabIndex={tab === value ? 0 : -1}
          onClick={() => onTab(value)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export type ScreenProps = {
  game: Game;
  guild: string;
  online: boolean;
  ops: Op[];
  live: Live;
  held: Held | null;
  conflicts: Conflict[];
  send: (payload: Payload) => Promise<void>;
  /** Rebuild, Publish and Update: sent in turn after every change queued before them; the answer, or undefined while it waits. */
  sendInOrder: (payload: RosterPayload | GamePayload) => Promise<unknown>;
  resolve: (conflict: Conflict, replace: boolean) => Promise<void>;
  discard: () => Promise<void>;
  change: { to: "/apps/gameday"; search: Record<string, string | undefined> };
  signIn: string;
  tab: GameTab;
  tabs: ReactNode;
  onTab: (tab: GameTab) => void;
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

/** The team and opponent logos, as the snapshot gives them. */
export function GameLogos({ game }: { game: Game }) {
  if (!game.team?.logo && !game.opponentLogo) return null;
  return (
    <span className="game-logos">
      {[game.team?.logo, game.opponentLogo].map(
        (src) =>
          src && (
            <img
              key={src}
              className="team-logo"
              src={src}
              width={36}
              height={36}
              alt=""
            />
          ),
      )}
    </span>
  );
}

/** The frame the Lineup and After tabs share: tabs, header, dock, review and Options. */
export function GameFrame({
  props,
  status,
  actions,
  options: extra,
  children,
  layers,
}: {
  props: ScreenProps;
  status: ReactNode;
  actions: ReactNode;
  options?: ReactNode;
  children: ReactNode;
  layers?: ReactNode;
}) {
  const { game, change, conflicts, resolve, tabs, tab } = props;
  const gameActions = useGameActions(props);
  const [options, setOptions] = useState(false);
  const [review, setReview] = useState(false);
  return (
    <AppShell
      app="gameday"
      title="Game Day"
      label="Game Day"
      brand
      dock={
        <>
          {status}
          <SyncStatus {...props} />
          <ConflictLine
            conflicts={conflicts}
            onReview={() => setReview(true)}
          />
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
                  {extra}
                  {gameActions.menu(() => setOptions(false))}
                  <Link className="button button--secondary" {...change}>
                    Change game
                  </Link>
                </>
              ),
            }
          : undefined
      }
    >
      <div className="app-page game-page">
        <div className="game-body">
          {tabs}
          <div className="game-panel" {...panelProps(tab)}>
            <header className="game-header">
              <GameLogos game={game} />
              <div className="game-title">
                <h2>{gameTitle(game)}</h2>
                <p>
                  {clock(game.startsAt, game.timeZone)}
                  {game.rink || game.lockerRoom
                    ? ` · ${placeWords(game.rink, game.lockerRoom)}`
                    : ""}
                </p>
              </div>
            </header>
            {children}
          </div>
        </div>
      </div>
      {layers}
      {gameActions.layers}
      {review && conflicts.length > 0 && (
        <ConflictReview
          game={game}
          conflicts={conflicts}
          resolve={resolve}
          onClose={() => setReview(false)}
        />
      )}
    </AppShell>
  );
}
