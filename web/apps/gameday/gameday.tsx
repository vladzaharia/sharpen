/**
 * Game Day is one entry with three kinds of page, and a later package adds to it by naming files:
 *
 * - A team view is `views/<view>.tsx`, opened at `/apps/gameday/team/<view>`. It default-exports the
 *   component (props: `ViewProps`) and exports `title`, the header's title. The router resolves the
 *   file name; nothing else needs registering.
 * - Styles are `css/<name>.css`. Every file in `css/` loads with this app, inside `@layer features`;
 *   `css/base.css` holds the frame, the hero, the steps, the dock and the shared parts.
 * - Browser checks are `scripts/gameday-check/<name>.mjs`. `scripts/gameday-browser-check.mjs` runs
 *   every file in that folder, each exporting `run(harness, size)`.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useLocation,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { Ban } from "lucide-react";
import {
  type ComponentType,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { BLOCKED_PEOPLE, RULEBOOK, SUB_LIST, SUBS } from "../../../src/copy";
import { serverNowMs } from "../../session-clock";
import { useBlockedCount } from "../../shell/account/block";
import { plural } from "../../team/format";
import {
  Button,
  ConfirmDialog,
  clearToasts,
  Empty,
  Pending,
  toast,
} from "../../ui";
import { usePageDefaults } from "../../use-page-search";
import { scopedSearch, signInUrl, useWorkspace } from "../../workspace";
import { usePhone } from "../device/context";
import { HoneStyles } from "../hone/styles";
import { useRulebookBack } from "../rulebook-link";
import { AnywayDialog, anywayOf } from "./anyway";
import { Lineup } from "./board";
import { calendarLink, rallySelection } from "./calendar-search";
import { gameKey, useGameRead, useToday } from "./data";
import { isDiscipline } from "./discipline-ops";
import { GamePage, GameShell, rallyRoom, type ScreenProps } from "./frame";
import { GameGate } from "./game/gate";
import { GameDetails } from "./game/page";
import { gameBack, gameLink } from "./game-links";
import { Home, ListFailure, ToHome } from "./home";
import {
  type Conflict,
  type Game,
  type GamePayload,
  gameScreen,
  isMarkConflict,
  latestFor,
  type Payload,
  privateGameUnavailable,
  type RosterPayload,
  resolveConflict,
  shownConflict,
  stampMark,
  submitOp,
  type Today,
  volatileWarning,
} from "./ops";
import { RallyPage } from "./page";
import { RallyQueues, useRallyQueues } from "./queues";
import { RollCall } from "./roll";
import { Settings } from "./settings";
import { defaultStep, type GameStep, isGameStep, useGameTime } from "./steps";
import { useTeam } from "./team";
import { WrapUp } from "./wrap-up";

// Every stylesheet in css/ and the kit's own load with the app, as links: the page's policy allows no inline style.
const sheets = Object.values(
  import.meta.glob<string>(["./css/*.css", "../../brand/css/*.css"], {
    eager: true,
    query: "?url",
    import: "default",
  }),
);
const views = import.meta.glob<{
  default: ComponentType<ViewProps>;
  title: string;
}>("./views/*.tsx");

/** A view's heading before its file is in, or when the file cannot be had. */
const VIEW_NAMES: Record<string, string> = {
  blocked: BLOCKED_PEOPLE,
  calendar: "Calendar",
  discipline: "Suspensions",
  events: "Team events",
  duties: "Duties",
  "find-sub": "Find sub",
  hone: "Hone",
  players: "Players",
  rules: RULEBOOK,
  season: "Season",
  settings: "Settings",
  subs: SUBS,
};

/** What a team view is given: the team Game Day is showing, and the day's read. */
export type ViewProps = {
  team: Today["teams"][number];
  guild: string;
  today: Today;
};

/** Whether the browser has a network; the polling and the dock follow it. */
export function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

export const gameTitle = (game: {
  team: { name: string } | null;
  opponent: unknown;
}) => {
  const sides = [game.team?.name, game.opponent ? String(game.opponent) : null];
  return sides.filter(Boolean).join(" vs ") || "Game";
};

/** Snapshot a legacy entry once. A changing destination object would restart
 * the replace on every router render, before the destination can open. */
function LegacyTeamView({ view }: { view: "games" | "add-player" }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const [destination] = useState(() =>
    view === "games"
      ? calendarLink(search, guild, search.team)
      : {
          to: "/apps/gameday/team/$view" as const,
          params: { view: "players" },
          search: scopedSearch(search, guild, {
            team: search.team,
            detail: "add",
          }),
        },
  );
  useEffect(() => {
    void navigate({ ...destination, replace: true });
  }, [destination, navigate]);
  return <Pending page />;
}

/** These stand over Next: a sheet on a phone, a pane beside it on a desktop. */
const OVER = {
  subs: { title: SUB_LIST, View: lazy(() => import("./views/subs")) },
  "find-sub": {
    title: VIEW_NAMES["find-sub"] ?? "",
    View: lazy(() => import("./views/find-sub")),
  },
};

export function GameDay() {
  const { guild } = useWorkspace();
  const { gameId, view } = useParams({ strict: false }) as {
    gameId?: string;
    view?: string;
  };
  return (
    <>
      {sheets.map((href) => (
        <link key={href} rel="stylesheet" href={href} precedence="gameday" />
      ))}
      <HoneStyles open={view === "hone"} />
      {gameId ? (
        <GameScreen key={`${guild}:${gameId}`} id={gameId} />
      ) : view === "games" || view === "add-player" ? (
        <LegacyTeamView key={view} view={view} />
      ) : view === "settings" ? (
        <Settings />
      ) : view === "subs" || view === "find-sub" ? (
        <Home over={OVER[view]} />
      ) : view ? (
        <TeamView key={`${guild}:${view}`} view={view} />
      ) : (
        <Home />
      )}
    </>
  );
}

/** A file in `views/`, inside Home's header and team switch. */
function TeamView({ view }: { view: string }) {
  const { guild } = useWorkspace();
  const online = useOnline();
  const list = useToday(guild);
  const calendar = view === "calendar";
  // Reconfirm the captain's grant on a fresh entry. A failed request must
  // never leave a private team's name, menu or actions on screen.
  const waiting =
    (calendar || view === "hone") &&
    !list.isFetchedAfterMount &&
    !list.isPaused;
  const today = list.error || waiting ? undefined : list.data;
  const { team, teams } = useTeam(today?.teams, guild, today?.timeZone);
  // These run to the edges and carry the first words themselves. Without a team there is no field to
  // stand on, and the words keep their margin.
  const field =
    ["players", "rules", "season", "discipline", "events"].includes(view) &&
    !list.error &&
    (!today || !!team);
  usePageDefaults({ guild, team: team?.id });
  const rulesBack = useRulebookBack(view === "rules" && !!team, team?.id);
  const blocked = useBlockedCount(guild);
  const search = useSearch({ strict: false });
  const types = calendar ? rallySelection(search).types?.split(",") : undefined;
  const load = views[`./views/${view}.tsx`];
  const loaded = useQuery({
    queryKey: ["gameday-view", view],
    queryFn: () => (load ? load() : Promise.reject(new Error("No view"))),
    enabled: Boolean(load),
    // Resolve the bundled page even offline. React Query would wait for the network first.
    networkMode: "always",
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const View = loaded.data?.default;
  const frame = (
    children: ReactNode,
    title = loaded.data?.title ?? VIEW_NAMES[view] ?? "Page not found",
  ) => (
    <RallyPage
      title={title}
      // These screens have a heading of their own.
      kind={
        !load || calendar || view === "hone" || view === "duties"
          ? "own"
          : field
            ? "bare"
            : "low"
      }
      back={
        !team && !list.isLoading && !waiting
          ? {
              to: "/apps/gameday",
              search: scopedSearch(search, guild, { team: undefined }),
            }
          : rulesBack
      }
      {...(view === "blocked" && {
        sign: <Ban />,
        paint: "steel" as const,
        wide: true,
        fact: blocked,
      })}
      team={team}
      themeTeamId={types && !types.includes("team") ? null : team?.id}
      teamLoading={list.isLoading || waiting}
      className={
        calendar ? "rally-calendar" : field ? "rally-field" : undefined
      }
    >
      <div className="gd-home">{children}</div>
    </RallyPage>
  );
  if (
    !load ||
    loaded.isError ||
    (loaded.isSuccess && !View) ||
    (view === "hone" && team?.coaching === false)
  )
    return frame(
      <Empty action={<ToHome team={teams.length > 1 ? team?.id : undefined} />}>
        Page not found.
      </Empty>,
    );
  if (list.error || (!list.data && list.isPaused))
    return frame(
      <ListFailure
        error={list.error}
        online={online}
        retry={() => void list.refetch()}
      />,
    );
  if (today && !team)
    return frame(
      <Empty action={<ToHome />}>
        {teams.length ? "Team not found." : "No teams."}
      </Empty>,
    );
  if (!View || !today || !team) return frame(<Pending page />);
  return frame(
    <RallyQueues
      guild={guild}
      team={team.id}
      identity={today}
      refresh={list.refetch}
    >
      <View key={team.id} team={team} guild={guild} today={today} />
    </RallyQueues>,
  );
}

export type { Held } from "./game-queue";

/** Said once per page when the browser keeps no queue on disk. */
const warnVolatile = volatileWarning((message) => toast_error(message));

const GameGuide = lazy(() => import("../../rinks/game"));
function GameScreen({ id }: { id: string }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const online = useOnline();
  const query = useGameRead(guild, id, online);
  const navigate = useNavigate();
  // A game merged into another opens as the one that stands.
  const stands = query.data?.guildId === guild ? query.data.id : id;
  useEffect(() => {
    if (stands !== id)
      void navigate({
        to: "/apps/gameday/$gameId",
        params: { gameId: stands },
        search,
        replace: true,
      });
  }, [stands, id, navigate, search]);
  // A cached fixture alone is not a current captain grant. Keep the
  // existing offline path, but await an online Calendar entry's first read.
  const rink = search.tab === "rink";
  const information = search.tab === "game" || rink;
  const checking =
    (search.origin === "schedule" || information) &&
    !query.isFetchedAfterMount &&
    query.isFetching;
  // Offline attendance may use a cached game. A refused team read must
  // never restore a locker-room report or its author's name.
  const canRead =
    query.data?.guildId === guild &&
    query.data.id === id &&
    !(information && privateGameUnavailable(query.error));
  const game =
    !checking && canRead && gameScreen(query.data, query.error) === "game"
      ? query.data
      : undefined;
  const exit = gameBack(search, guild, game?.teamId, game?.id);
  const error =
    query.error ?? (query.isPaused ? new Error("You are offline.") : null);
  return (
    <GameShell
      game={game}
      back={
        rink && game && search.entry !== "venue"
          ? {
              ...gameLink(search, guild, game, "game"),
              replace: true,
              label: "Game details",
            }
          : exit
      }
      loading={query.isLoading || checking}
      rink={rink}
      information={information}
    >
      {game ? (
        <RallyQueues
          guild={guild}
          team={game.teamId}
          gameId={game.id}
          identity={game}
          readError={query.error}
          refresh={query.refetch}
        >
          <OpenGame game={game} guild={guild} online={online} exit={exit} />
        </RallyQueues>
      ) : (
        <GameGate
          name={rink ? "Rink guide" : information ? "Game details" : "Game"}
          error={error}
          online={online}
          retry={() => void query.refetch()}
        />
      )}
    </GameShell>
  );
}

export function OpenGame({
  game,
  guild,
  online,
  exit,
  renderHome,
}: {
  game: Game;
  renderHome?: (props: ScreenProps) => ReactNode;
  guild: string;
  online: boolean;
  exit: ScreenProps["change"];
}) {
  const id = game.id;
  const refresh = usePhone()?.refresh;
  const revision = `${id}:${game.revision}`;
  const seen = useRef(revision);
  useEffect(() => {
    if (refresh && online && seen.current !== revision) {
      seen.current = revision;
      refresh();
    }
  }, [refresh, online, revision]);
  const search = useSearch({ strict: false });
  const { pathname, searchStr } = useLocation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const asked = (search as { tab?: unknown }).tab;
  // Stay on the step the captain opened. Home and each step's controls keep ticking.
  const [opened] = useState(() => serverNowMs(game.serverClock));
  const time = useGameTime(game);
  const step: GameStep = isGameStep(asked) ? asked : defaultStep(game, opened);
  usePageDefaults(renderHome ? {} : { guild, team: game.teamId, tab: step });
  const setStep = useCallback(
    (next: GameStep) => {
      if (!renderHome && next === asked) return;
      // A receipt from one step never covers the next step's dock.
      clearToasts();
      void navigate(gameLink(search, guild, { id, teamId: game.teamId }, next));
    },
    [navigate, guild, id, game.teamId, search, renderHome, asked],
  );
  const {
    game: {
      offline,
      wiring,
      settle,
      conflicts,
      held,
      setHeld,
      anyway,
      setAnyway,
      reviewName,
      loadConflicts,
    },
  } = useRallyQueues();
  const { queue } = offline;
  const ops = useMemo(
    () =>
      offline.ops.filter(
        (op) =>
          !isDiscipline(op.payload) && (op.payload as Payload).gameId === id,
      ),
    [offline.ops, id],
  );
  const heldHere = ops.some((op) => op.opId === offline.held);
  const send = useCallback(
    async (payload: Payload, options?: { settle?: boolean }) => {
      let opId: string;
      try {
        opId = await submitOp(
          {
            queue,
            blocked: wiring.blocked,
            settle,
            stamp: (body, ops) =>
              stampMark(
                body,
                client.getQueryData<Game>(gameKey(guild, body.gameId)),
                ops,
              ),
            newId: () => crypto.randomUUID(),
          },
          payload,
          Boolean(options?.settle),
        );
      } catch (error) {
        toast_error((error as Error).message);
        return "unsaved";
      }
      warnVolatile(offline.store);
      const end = await queue.outcome(opId);
      if (!end) return "waits";
      // A refusal or a newer change is told by the queue itself.
      return "result" in end && !("conflict" in (end.result as object))
        ? "saved"
        : "unsaved";
    },
    [client, guild, offline.store, queue, settle, wiring.blocked],
  );
  // Every answer to an alert goes through here, wherever on the page it was given.
  const [answered, setAnswered] = useState(
    () => new Map<string, { gameId: string; alert: Game["alerts"][number] }>(),
  );
  const answer = useCallback<typeof send>(
    (payload, options) => {
      const alert =
        "alertId" in payload &&
        game.alerts.find(({ id }) => id === payload.alertId);
      if (alert)
        setAnswered((before) =>
          new Map(before).set(alert.id, { gameId: game.id, alert }),
        );
      return send(payload, options);
    },
    [send, game.id, game.alerts],
  );
  const settled = {
    alerts: [...answered.values()]
      .filter((item) => item.gameId === game.id)
      .map((item) => item.alert),
    forget: (alertId: string) =>
      setAnswered((before) => {
        const next = new Map(before);
        next.delete(alertId);
        return next;
      }),
  };
  // A page that is leaving sends what waits to settle.
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === "hidden") {
        settle.flush();
        void queue.replay();
      }
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [queue, settle]);

  const [discarding, setDiscarding] = useState(false);
  const discard = useCallback(async () => setDiscarding(true), []);
  const dropQueued = useCallback(
    async (only: string | null) => {
      if (only) await queue.remove([only]);
      else await queue.remove(ops.map((op) => op.opId));
      setHeld(null);
      setDiscarding(false);
    },
    [queue, ops, setHeld],
  );

  /**
   * This game's conflicts as the review shows them: theirs is what the game holds now,
   * and mine the latest intent (later taps for a held row merge into it).
   */
  const shownConflicts = useMemo(
    () =>
      conflicts
        .filter((conflict) => conflict.gameId === id)
        .map(
          (conflict) =>
            ({
              ...shownConflict(conflict, game),
              mine: latestFor(conflict, offline.ops).mine,
            }) as Conflict,
        ),
    [conflicts, game, id, offline.ops],
  );
  const resolve = useCallback(
    (conflict: Conflict, replace: boolean) =>
      resolveConflict(
        {
          queue,
          store: offline.store,
          reviewName,
          reload: () => loadConflicts(offline.store),
        },
        conflict,
        replace,
      ),
    [loadConflicts, offline.store, queue, reviewName],
  );

  const live = useMemo(
    () => ({
      sending: offline.sending,
      held: offline.held,
      conflicts: shownConflicts
        .filter(isMarkConflict)
        .map((conflict) => conflict.personId),
    }),
    [shownConflicts, offline.held, offline.sending],
  );

  /** Rebuild, Publish and Update go out in turn behind every change queued before them. */
  const sendInOrder = useCallback(
    async (payload: RosterPayload | GamePayload) => {
      settle.flush();
      try {
        return await queue.send(
          stampMark(
            payload,
            client.getQueryData<Game>(gameKey(guild, payload.gameId)),
            queue.ops(),
          ),
        );
      } catch (error) {
        const ask = anywayOf(payload as Payload, error);
        if (!ask) throw error;
        setAnyway(ask);
        return undefined;
      }
    },
    [client, guild, queue, settle, setAnyway],
  );

  const signIn = signInUrl(pathname + searchStr);
  const count = ops.length;
  const props: ScreenProps = {
    home: Boolean(renderHome),
    time,
    game,
    guild,
    online,
    ops,
    live,
    held: heldHere ? held : null,
    conflicts: shownConflicts,
    send: answer,
    settled,
    sendInOrder,
    resolve,
    discard,
    change: exit,
    signIn,
    step,
    onStep: setStep,
  };
  const Screen =
    asked === "game"
      ? GameDetails
      : step === "lineup"
        ? Lineup
        : step === "roll"
          ? RollCall
          : WrapUp;
  return (
    <>
      {renderHome ? (
        renderHome(props)
      ) : asked === "rink" ? (
        <GamePage>
          <div className="gd-home">
            <Suspense fallback={<Pending page />}>
              <GameGuide
                rink={game.rink}
                context={rallyRoom(game, guild)}
                title={gameTitle(game)}
              />
            </Suspense>
          </div>
        </GamePage>
      ) : (
        <Screen {...props} />
      )}
      {anyway && (
        <AnywayDialog
          ask={anyway}
          forfeit={game.forfeit}
          onClose={() => setAnyway(null)}
          onConfirm={(payload) => {
            setAnyway(null);
            void send(payload);
          }}
        />
      )}
      {discarding && (
        <ConfirmDialog
          title={`Discard ${plural(count, "change")}`}
          confirm="Discard all"
          tone="danger"
          onConfirm={() => void dropQueued(null)}
          onClose={() => setDiscarding(false)}
        >
          {heldHere && count > 1 ? (
            <Button onClick={() => void dropQueued(offline.held)}>
              Discard the held change
            </Button>
          ) : null}
        </ConfirmDialog>
      )}
    </>
  );
}

const toast_error = (message: string) => toast(message, "error");
