import { Link, useParams, useSearch } from "@tanstack/react-router";
import {
  BookOpen,
  CalendarDays,
  Compass,
  Goal,
  UserRoundPlus,
  UsersRound,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { RULES_TITLE, SUBS, TOUR_COPY } from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";
import { useTourHere } from "../../tour/context";
import { IconButton, Sheet } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import type { Op } from "../queue-store";
import {
  AppHeader,
  AppNav,
  AppPage,
  AppShell,
  type GameBack,
  StaffIdentity,
} from "../shell";
import { useGameAlerts } from "./alerts";
import { type Home, useToday } from "./data";
import { Dock, type DockLine } from "./dock";
import { useGameActions } from "./game-actions";
import type { Held } from "./gameday";
import { Hero } from "./hero";
import type {
  Conflict,
  Game,
  GamePayload,
  Live,
  Payload,
  RosterPayload,
  Today,
} from "./ops";
import { ConflictReview } from "./review";
import {
  type GameStep,
  STEP_PANEL_ID,
  STEPS,
  Steps,
  type useGameTime,
} from "./steps";
import { TeamSwitch } from "./team";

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

const routes = [
  { view: "games", label: "Schedule", icon: CalendarDays },
  { view: "players", label: "Players", icon: UsersRound },
  { view: "subs", label: SUBS, icon: UserRoundPlus },
  { view: "rules", label: RULES_TITLE, icon: BookOpen },
] as const;

export function GameHeader({
  counts,
  team,
  teamLoading,
  today,
  back,
  children,
}: {
  counts?: Pick<Home, "subs" | "players">;
  team?: Today["teams"][number];
  teamLoading?: boolean;
  today?: Today;
  back?: GameBack;
  children?: ReactNode;
}) {
  const tour = useTourHere();
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { view, gameId } = useParams({ strict: false });
  const list = useToday(guild, Boolean(gameId && team));
  const current =
    view === "find-sub"
      ? "subs"
      : view === "discipline" || view === "add-player"
        ? "players"
        : view;
  const teamSearch = scopedSearch(search, guild, { team: team?.id });
  return (
    <AppHeader
      app="gameday"
      back={back}
      nav={
        team && (
          <AppNav label={APP_NAMES.gameday}>
            <Link
              to="/apps/gameday"
              search={teamSearch}
              activeOptions={{ exact: true }}
              aria-current={!current ? "page" : undefined}
            >
              <Goal aria-hidden />
              <span>Game day</span>
            </Link>
            {routes.map(({ view, label, icon: Icon }) => (
              <Link
                key={view}
                to="/apps/gameday/team/$view"
                params={{ view }}
                search={teamSearch}
                aria-current={current === view ? "page" : undefined}
              >
                <Icon aria-hidden />
                <span>
                  {label}
                  {counts && (view === "players" || view === "subs") && (
                    <span className="sr-only">, {counts[view]}</span>
                  )}
                </span>
              </Link>
            ))}
          </AppNav>
        )
      }
      context={
        <TeamSwitch
          team={team}
          today={today ?? list.data}
          loading={teamLoading || list.isLoading}
        />
      }
      identity={<StaffIdentity />}
    >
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
    </AppHeader>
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
  priority,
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
  priority?: ReactNode;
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
        <GameHeader team={game.team ?? undefined} back={change}>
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
    >
      <AppPage className="gd-page">
        <Hero game={game} />
        <div className="app-content gd-work">
          {priority}
          <div className="gd-rail">
            <Steps step={step} onStep={onStep} game={game} />
          </div>
          <div className="gd-frame" data-aside={aside ? "" : undefined}>
            <section className="gd-main" id={STEP_PANEL_ID} aria-label={label}>
              {children}
            </section>
            {aside && <aside className="gd-aside">{aside}</aside>}
          </div>
        </div>
      </AppPage>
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
    </AppShell>
  );
}
