import { Link, useParams, useSearch } from "@tanstack/react-router";
import {
  ArrowUpRight,
  CalendarDays,
  Goal,
  Settings,
  UserRoundPlus,
  UsersRound,
} from "lucide-react";
import { createContext, type ReactNode, useContext, useState } from "react";
import { Portal } from "../../../packages/ui/src";
import { SUBS } from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";
import { appWindow } from "../../hosts";
import { GuideLabel, RinkActions } from "../../rinks/report";
import { serverNowMs } from "../../server-clock";
import { useTourTeam } from "../../tour/context";
import { Sheet } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { HoneNav } from "../hone/mark";
import { HoneMenu } from "../hone/menu";
import type { Op } from "../queue-store";
import {
  AppHeader,
  AppNav,
  AppPage,
  AppShell,
  AppSignOut,
  type GameBack,
  StaffIdentity,
} from "../shell";
import { useGameAlerts } from "./alerts";
import { calendarLink } from "./calendar-search";
import { gameKey, type Home, todayKey, useToday } from "./data";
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
  type Today,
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
  /** The game’s own team on Home or Calendar. */
  change: RallyBack;
  signIn: string;
  step: GameStep;
  onStep: (step: GameStep) => void;
};

const routes = [
  { view: "calendar", label: "Calendar", icon: CalendarDays },
  { view: "players", label: "Players", icon: UsersRound },
  { view: "hone", label: "Hone", icon: HoneNav },
  { view: "subs", label: SUBS, icon: UserRoundPlus },
  { view: "settings", label: "Settings", icon: Settings },
] as const;

export function GameHeader({
  counts,
  team,
  themeTeamId,
  teamLoading,
  today,
  back,
  children,
}: {
  counts?: Pick<Home, "subs" | "players">;
  team?: Today["teams"][number];
  themeTeamId?: string | null;
  teamLoading?: boolean;
  today?: Today;
  back?: GameBack;
  children?: ReactNode;
}) {
  useTourTeam(team?.id);
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { view, gameId } = useParams({ strict: false });
  // A disabled query can still hold the roster from before a game refusal.
  // Only the active game or the parent page can supply a team list.
  const readGameTeams = Boolean(gameId && team);
  const list = useToday(guild, readGameTeams);
  const roster = readGameTeams ? list.data : today;
  const current =
    view === "find-sub"
      ? "subs"
      : view === "discipline"
        ? "players"
        : back?.to === "/apps/gameday/team/$view"
          ? back.params.view
          : view === "rules"
            ? back?.search.origin === "schedule"
              ? "calendar"
              : undefined
            : view;
  const teamSearch = scopedSearch(search, guild, { team: team?.id });
  return (
    <AppHeader
      app="gameday"
      themeTeams={!teamLoading && roster?.guildId === guild ? roster.teams : []}
      themeTeamId={themeTeamId === undefined ? (team?.id ?? null) : themeTeamId}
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
            {routes
              .filter(({ view }) => view !== "hone" || team.coaching !== false)
              .map(({ view, label, icon: Icon }) =>
                view === "hone" && team.hone === "plus" ? (
                  <HoneMenu
                    key={view}
                    team={team.id}
                    staff
                    current={current === view}
                  />
                ) : (
                  <Link
                    key={view}
                    className={view === "hone" ? "hone-nav" : undefined}
                    to="/apps/gameday/team/$view"
                    params={{ view }}
                    search={
                      current === view &&
                      back?.to === "/apps/gameday/team/$view"
                        ? back.search
                        : current === "calendar" && view === "calendar"
                          ? calendarLink(back?.search ?? search, guild, team.id)
                              .search
                          : teamSearch
                    }
                    aria-current={current === view ? "page" : undefined}
                  >
                    {view === "hone" ? (
                      <HoneNav tier={team.hone} staff />
                    ) : (
                      <>
                        <Icon aria-hidden />
                        <span>
                          {label}
                          {counts &&
                            (view === "players" || view === "subs") && (
                              <span className="sr-only">, {counts[view]}</span>
                            )}
                        </span>
                      </>
                    )}
                  </Link>
                ),
              )}
          </AppNav>
        )
      }
      context={
        (!gameId || team) && (
          <TeamSwitch
            team={team}
            today={roster}
            loading={teamLoading || list.isLoading}
          />
        )
      }
      identity={
        appWindow() ? (
          !team && !teamLoading && <AppSignOut />
        ) : (
          <StaffIdentity />
        )
      }
    >
      {children}
    </AppHeader>
  );
}

const GameControls = createContext<{
  bell: HTMLSpanElement | null;
  dock: HTMLDivElement | null;
}>({ bell: null, dock: null });

/** Keep the same header through the first read, including an open app picker.
 * Only the authorized step supplies the alert and dock controls. */
export function GameShell({
  rink,
  game,
  back,
  loading,
  information,
  children,
}: {
  game?: Game;
  rink?: boolean;
  back: RallyBack;
  loading: boolean;
  information: boolean;
  children: ReactNode;
}) {
  const [bell, setBell] = useState<HTMLSpanElement | null>(null);
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  return (
    <AppShell
      app="gameday"
      title={
        rink ? "Rink guide" : information ? "Game details" : APP_NAMES.gameday
      }
      label={APP_NAMES.gameday}
      header={
        <GameHeader team={gameTeam(game)} teamLoading={loading} back={back}>
          {game && <span className="gd-control-slot" ref={setBell} />}
        </GameHeader>
      }
      dock={
        game &&
        !information && <div className="gd-control-slot" ref={setDock} />
      }
    >
      <GameControls value={{ bell, dock }}>{children}</GameControls>
    </AppShell>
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
  const { bell, dock } = useContext(GameControls);
  return (
    <>
      <Portal container={bell}>{alerts.bell}</Portal>
      {!information && (
        <Portal container={dock}>
          <Dock
            sync={sync}
            status={status}
            actions={actions}
            tools={tools}
            onOptions={() => setOptions(true)}
          />
        </Portal>
      )}
      <AppPage className="gd-page">
        <Hero game={game} showEnd={information} />
        {information && (
          <RinkActions
            rink={game.rink}
            context={rallyRoom(game, props.guild)}
            link={
              <Link
                {...gameLink(search, props.guild, game, "rink")}
                className="button button--secondary"
              >
                <GuideLabel />
              </Link>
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
    </>
  );
}
