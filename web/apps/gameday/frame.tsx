import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { createContext, type ReactNode, useContext, useState } from "react";
import { sideOfRink } from "../../rinks/browse";
import { GuideLabel, RinkActions } from "../../rinks/report";
import { serverNowMs } from "../../server-clock";
import { SideLink } from "../../shell/area";
import { Sheet } from "../../ui";
import type { Op } from "../queue-store";
import { useGameAlerts } from "./alerts";
import { gameKey, todayKey } from "./data";
import { Dock, type DockLine, DockStatus } from "./dock";
import { useGameActions } from "./game-actions";
import { GameLinks, gameLink, type RallyBack } from "./game-links";
import type { Held } from "./gameday";
import { Hero } from "./hero";
import {
  type Conflict,
  type Game,
  type GamePayload,
  gameTeam,
  type Live,
  type Payload,
  type RosterPayload,
} from "./ops";
import { RallyPage } from "./page";
import { ConflictReview } from "./review";
import {
  type GameStep,
  STEP_PANEL_ID,
  STEPS,
  Steps,
  type useGameTime,
} from "./steps";

export type Sent = "saved" | "waits" | "unsaved";

export type ScreenProps = {
  home?: boolean;
  game: Game;
  time: ReturnType<typeof useGameTime>;
  guild: string;
  online: boolean;
  ops: Op[];
  live: Live;
  held: Held | null;
  conflicts: Conflict[];
  /** Stores one change. "saved" and "unsaved" once the server has answered it, "waits" while it is still queued. */
  send: (payload: Payload, options?: { settle?: boolean }) => Promise<Sent>;
  /** Rebuild, Publish and Update: sent in turn after every change queued before them; the answer, or undefined while it waits. */
  sendInOrder: (payload: RosterPayload | GamePayload) => Promise<unknown>;
  resolve: (conflict: Conflict, replace: boolean) => Promise<void>;
  discard: () => Promise<void>;
  /** The game’s own team on Home or Calendar. */
  change: RallyBack;
  signIn: string;
  step: GameStep;
  onStep: (step: GameStep) => void;
};

const GameControls = createContext<{
  team?: ReturnType<typeof gameTeam>;
  back?: RallyBack;
  loading: boolean;
  title: string;
  /** Nothing is known of the game yet, so the page has no name. */
  waiting?: boolean;
}>({ loading: false, title: "Game" });

/** What every state of one game says about itself, whichever part of it is shown. */
export function GameShell({
  game,
  back,
  loading,
  information,
  waiting,
  children,
}: {
  waiting?: boolean;
  game?: Game;
  back: RallyBack;
  loading: boolean;
  information: boolean;
  children: ReactNode;
}) {
  return (
    <GameControls
      value={{
        team: gameTeam(game),
        back,
        loading,
        title: information ? "Game details" : "Game",
        waiting,
      }}
    >
      {children}
    </GameControls>
  );
}

export function GamePage({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  const { team, back, loading, title, waiting } = useContext(GameControls);
  return (
    <RallyPage
      title={waiting ? "" : title}
      kind={waiting ? "own" : undefined}
      team={team}
      teamLoading={loading}
      // The game page has its own ways on, so one drawn here would go again.
      back={waiting ? undefined : back}
      className={className}
      wide
    >
      {children}
    </RallyPage>
  );
}

export function rallyRoom(game: ScreenProps["game"], guild: string) {
  return {
    guild,
    gameId: game.id,
    team: game.team?.name ?? "",
    csrf: game.csrf,
    room: game.room,
    scheduleRoom:
      game.scheduleRoom ||
      (game.status === "scheduled" &&
        game.endsAt * 1000 > serverNowMs(game.serverClock))
        ? game.scheduleRoom
        : undefined,
    refresh: [gameKey(guild, game.id), todayKey(guild)],
  };
}

/** Every step owns its page, sync and Options. Its controls keep the same
 * queue context when placed in the persistent frame. */
export function GameFrame({
  props,
  information,
  status,
  actions,
  tools,
  options: extra,
  aside,
  priority,
  children,
  layers,
}: {
  props: ScreenProps;
  information?: boolean;
  /** The dock's quiet line, or a receipt with `now`; sync and conflicts take the line over when they must. */
  status?: DockLine;
  actions?: ReactNode;
  /** Icon buttons beside Options, such as Find player. */
  tools?: ReactNode;
  options?: ReactNode;
  aside?: ReactNode;
  priority?: ReactNode;
  children: ReactNode;
  layers?: ReactNode;
}) {
  const { game, change, conflicts, resolve, step, onStep } = props;
  const search = useSearch({ strict: false });
  const gameActions = useGameActions(props);
  const [options, setOptions] = useState(false);
  const [review, setReview] = useState(false);
  const alerts = useGameAlerts(props);
  const label =
    step === "lineup" && game.lineupEnabled === false
      ? "Replies"
      : STEPS.find(({ key }) => key === step)?.label;
  const sync = { ...props, onReview: () => setReview(true) };
  const rinkFirst = step === "roll" && Boolean(aside);
  return (
    <>
      <GamePage className={information ? "gd-page" : "gd-page gd-page--docked"}>
        <Hero game={game} showEnd={information} />
        {information && (
          <RinkActions
            rink={game.rink}
            context={rallyRoom(game, props.guild)}
            link={
              <SideLink
                side={sideOfRink(game.rink) ?? ""}
                className="button button--secondary"
              >
                <GuideLabel />
              </SideLink>
            }
          />
        )}
        <div className="app-content gd-work">
          {information ? (
            <>
              <GameLinks props={props} onOptions={() => setOptions(true)} />
              <DockStatus home sync={sync} />
              {priority}
              {children}
            </>
          ) : (
            <>
              <div className="gd-rail">
                <Link
                  className="gd-details-link"
                  {...gameLink(search, props.guild, game, "game")}
                >
                  Game details <ArrowUpRight size={16} aria-hidden />
                </Link>
                <Steps step={step} onStep={onStep} game={game} />
              </div>
              {priority}
              <div
                className="gd-frame"
                data-aside={aside ? "" : undefined}
                data-board={rinkFirst || undefined}
              >
                {rinkFirst && (
                  <aside className="gd-aside gd-roll-rink">{aside}</aside>
                )}
                <section
                  className="gd-main"
                  id={STEP_PANEL_ID}
                  aria-label={label}
                >
                  {children}
                </section>
                {!rinkFirst && aside && (
                  <aside className="gd-aside">{aside}</aside>
                )}
              </div>
            </>
          )}
        </div>
        {!information && (
          <div className="app-dock gd-dock" data-tour-clear="" data-docked="">
            <Dock
              sync={sync}
              status={status}
              actions={actions}
              tools={tools}
              onOptions={() => setOptions(true)}
            />
          </div>
        )}
      </GamePage>
      {options && (
        <Sheet title="Options" onClose={() => setOptions(false)}>
          {extra}
          {gameActions.menu(() => setOptions(false))}
          <Link className="button button--secondary" {...change}>
            Change game
          </Link>
        </Sheet>
      )}
      {layers}
      {alerts.sheet}
      {gameActions.layers}
      {review && conflicts.length > 0 && (
        <ConflictReview
          game={game}
          conflicts={conflicts}
          resolve={resolve}
          onClose={() => setReview(false)}
        />
      )}
    </>
  );
}
