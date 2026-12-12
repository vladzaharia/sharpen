import { Link } from "@tanstack/react-router";
import { ChevronLeft, Compass } from "lucide-react";
import { type ReactNode, useState } from "react";
import { TOUR_COPY } from "../../../src/copy";
import { APP_NAMES, appMarkPath } from "../../../src/core/app-names";
import { dayLabel } from "../../team/format";
import { useTourHere } from "../../tour/context";
import { IconButton } from "../../ui";
import type { Op } from "../queue-store";
import { AppShell } from "../shell";
import { useGameAlerts } from "./alerts";
import { Dock, type DockLine } from "./dock";
import { useGameActions } from "./game-actions";
import { gameTitle, type Held } from "./gameday";
import { Facts, Hero } from "./hero";
import type {
  Conflict,
  Game,
  GamePayload,
  Live,
  Payload,
  RosterPayload,
} from "./ops";
import { ConflictReview } from "./review";
import { type GameStep, STEP_PANEL_ID, STEPS, Steps } from "./steps";

export type ScreenProps = {
  game: Game;
  guild: string;
  online: boolean;
  ops: Op[];
  live: Live;
  held: Held | null;
  conflicts: Conflict[];
  send: (payload: Payload, options?: { settle?: boolean }) => Promise<void>;
  /** Rebuild, Publish and Update: sent in turn after every change queued before them; the answer, or undefined while it waits. */
  sendInOrder: (payload: RosterPayload | GamePayload) => Promise<unknown>;
  resolve: (conflict: Conflict, replace: boolean) => Promise<void>;
  discard: () => Promise<void>;
  /** Home: where Back and Change game go. */
  change: { to: "/apps/gameday"; search: Record<string, string | undefined> };
  signIn: string;
  step: GameStep;
  onStep: (step: GameStep) => void;
};

/** The bar at the top of every Game Day page: Back, the title, and what the page keeps at the end. */
export function GameHeader({
  title,
  lead,
  back,
  children,
}: {
  title: string;
  /** Drawn between Back and the title, such as the team's crest. */
  lead?: ReactNode;
  back: {
    to: "/apps" | "/apps/gameday";
    search: Record<string, string | undefined>;
  };
  children?: ReactNode;
}) {
  const tour = useTourHere();
  return (
    <header className="app-header gd-header" data-tour-clear>
      <Link
        className="button button--quiet icon-button"
        aria-label="Back"
        title="Back"
        {...(back as { to: "/apps/gameday"; search: Record<string, string> })}
      >
        <ChevronLeft size={20} aria-hidden />
      </Link>
      <img
        src={appMarkPath("gameday")}
        width="28"
        height="28"
        alt={title === APP_NAMES.gameday ? "" : APP_NAMES.gameday}
      />
      {lead}
      <h1>{title}</h1>
      {(children || tour) && (
        <div className="gd-header-end">
          {tour && (
            <IconButton
              label={TOUR_COPY.button}
              variant="quiet"
              disabled={tour.running}
              onClick={tour.start}
            >
              <Compass size={18} aria-hidden />
            </IconButton>
          )}
          {children}
        </div>
      )}
    </header>
  );
}

/**
 * The frame every step shares: the date, the hero, the steps track, then the step's own
 * content, with one dock under it. A step passes its dock line and buttons; the frame owns
 * sync, conflicts and Options. `aside` is the second column from tablet width up.
 */
export function GameFrame({
  props,
  status,
  actions,
  tools,
  options: extra,
  aside,
  children,
  layers,
}: {
  props: ScreenProps;
  /** The dock's quiet line, or a receipt with `now`; sync and conflicts take the line over when they must. */
  status?: DockLine;
  actions: ReactNode;
  /** Icon buttons beside Options, such as Find player. */
  tools?: ReactNode;
  options?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  layers?: ReactNode;
}) {
  const { game, change, conflicts, resolve, step, onStep } = props;
  const gameActions = useGameActions(props);
  const [options, setOptions] = useState(false);
  const [review, setReview] = useState(false);
  const alerts = useGameAlerts(props);
  const label = STEPS.find(({ key }) => key === step)?.label;
  return (
    <AppShell
      app="gameday"
      title={APP_NAMES.gameday}
      label={APP_NAMES.gameday}
      header={
        <GameHeader
          title={dayLabel(game.startsAt, game.timeZone)}
          back={change}
        >
          {alerts.bell}
        </GameHeader>
      }
      dock={
        <Dock
          sync={{ ...props, onReview: () => setReview(true) }}
          status={status}
          actions={actions}
          tools={tools}
          onOptions={() => setOptions(true)}
        />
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
      <div className="app-page gd-page">
        <div className="gd-frame" data-aside={aside ? "" : undefined}>
          <div className="gd-hero">
            <h2 className="sr-only">{gameTitle(game)}</h2>
            <Hero game={game} />
          </div>
          <div className="gd-rail">
            <Facts game={game} />
            <Steps step={step} onStep={onStep} game={game} />
          </div>
          <section className="gd-main" id={STEP_PANEL_ID} aria-label={label}>
            {children}
          </section>
          {aside && <aside className="gd-aside">{aside}</aside>}
        </div>
      </div>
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
    </AppShell>
  );
}
