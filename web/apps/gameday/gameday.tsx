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
import {
  type ComponentType,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { LINEUP_METHOD_FAILED } from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";
import { ApiError, get, post, workspaceKey } from "../../client";
import { dayLabel, plural } from "../../team/format";
import {
  Button,
  ConfirmDialog,
  clearToasts,
  Empty,
  Failure,
  Pending,
  toast,
} from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useOfflineQueue } from "../queue";
import { MAX_AGE, type QueueStore } from "../queue-store";
import { After } from "./after";
import { type Anyway, AnywayDialog, anywayOf } from "./anyway";
import { useToday } from "./data";
import type { ScreenProps } from "./frame";
import { todayKey } from "./game-actions";
import { Home, HomeFrame, ListFailure, Page, refusal, ToHome } from "./home";
import { Lineup } from "./lineup";
import {
  applyPoll,
  type Conflict,
  classifyGameday,
  conflictRows,
  createSettle,
  deniedBy,
  type Game,
  type GamePayload,
  gamedayWiring,
  gameScreen,
  isMarkConflict,
  isWaitlistPayload,
  latestFor,
  type Payload,
  type RosterPayload,
  resolveConflict,
  resultWords,
  sendFresh,
  shownConflict,
  stampMark,
  submitOp,
  type Today,
  type Viewer,
  volatileWarning,
  type WaitlistPayload,
} from "./ops";
import { RollCall } from "./roll-call";
import { defaultStep, type GameStep, isGameStep } from "./steps";
import { TeamSwitch, useTeam } from "./team";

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

/** What a team view is given: the team Game Day is showing, and the day's read. */
export type ViewProps = {
  team: Today["teams"][number];
  guild: string;
  today: Today;
};

const REVIEW = ":review";
export const gameKey = (guild: string, id: string) => [
  ...workspaceKey(guild),
  "gameday-game",
  id,
];

/** The game's waitlist read; under the game's key, so a saved op that refreshes the game refreshes it too. */
export const waitlistKey = (guild: string, id: string) => [
  ...gameKey(guild, id),
  "waitlist",
];

/** A move in the server held back because the seat is full; the waitlist panel asks, then resends it with `anyway`. */
export const askKey = (guild: string, id: string) => [
  ...workspaceKey(guild),
  "gameday-waitlist-ask",
  id,
];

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

const offlineError = (error: unknown) =>
  !(error instanceof ApiError) || error.status === 0;

export const gameTitle = (game: {
  team: { name: string } | null;
  opponent: unknown;
}) => {
  const sides = [game.team?.name, game.opponent ? String(game.opponent) : null];
  return sides.filter(Boolean).join(" vs ") || "Game";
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
      {gameId ? (
        <GameScreen key={`${guild}:${gameId}`} id={gameId} />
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
  const { team, teams, select } = useTeam(
    list.data?.teams,
    guild,
    list.data?.timeZone,
  );
  const search = useSearch({ strict: false });
  const load = views[`./views/${view}.tsx`];
  const loaded = useQuery({
    queryKey: ["gameday-view", view],
    queryFn: () => (load ? load() : Promise.reject(new Error("No view"))),
    enabled: Boolean(load),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const View = loaded.data?.default;
  const frame = (children: ReactNode, title: string = APP_NAMES.gameday) => (
    <HomeFrame
      title={title}
      back={{ to: "/apps/gameday", search: scopedSearch(search, guild) }}
      end={<TeamSwitch team={team} teams={teams} onSelect={select} />}
    >
      <Page>{children}</Page>
    </HomeFrame>
  );
  if (!load || loaded.isError)
    return frame(<Empty action={<ToHome />}>Page not found.</Empty>);
  if (list.error)
    return frame(
      <ListFailure
        error={list.error}
        online={online}
        retry={() => void list.refetch()}
      />,
    );
  if (list.data && !team)
    return frame(<Empty action={<ToHome />}>No teams.</Empty>);
  if (!View || !list.data || !team) return frame(<Pending page />);
  return frame(
    <View team={team} guild={guild} today={list.data} />,
    loaded.data?.title,
  );
}

type Held = { message: string; signedOut: boolean };

/** Said once per page when the browser keeps no queue on disk. */
const warnVolatile = volatileWarning((message) => toast_error(message));

function GameScreen({ id }: { id: string }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { pathname } = useLocation();
  const client = useQueryClient();
  const online = useOnline();
  const key = gameKey(guild, id);
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const asked = client.getQueryData<Game>(key);
      const next = await get<
        | Game
        | { unchanged: true; revision: number; csrf: string; viewer: Viewer }
      >("/api/gameday/game", {
        guild,
        values: { id, ...(asked ? { since: asked.revision } : {}) },
        signal,
      });
      // Read again: a save may have patched the cache while the poll was out.
      const before = client.getQueryData<Game>(key);
      if ("unchanged" in next)
        return before
          ? { ...before, csrf: next.csrf, viewer: next.viewer }
          : (before as never);
      return applyPoll(before, next);
    },
    // The poll stops with the tab; going offline or hidden costs nothing.
    refetchInterval: online ? 10_000 : false,
    refetchIntervalInBackground: false,
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
  const game = query.data;
  const denied = deniedBy(query.error);
  const csrf = useRef("");
  if (game) csrf.current = game.csrf;
  const viewer = game?.viewer?.discordId ?? "";
  const ready = Boolean(game?.csrf && viewer && !denied);

  const navigate = useNavigate();
  const asked = (search as { tab?: unknown }).tab;
  const [opened] = useState(() => Date.now());
  const step: GameStep = isGameStep(asked)
    ? asked
    : game
      ? defaultStep(game, opened)
      : "roll";
  const setStep = useCallback(
    (next: GameStep) => {
      // A receipt from one step never covers the next step's dock.
      clearToasts();
      void navigate({
        to: ".",
        search: (before: Record<string, unknown>) => ({ ...before, tab: next }),
        replace: true,
      } as never);
    },
    [navigate],
  );
  const [held, setHeld] = useState<Held | null>(null);
  const [anyway, setAnyway] = useState<Anyway | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  /** Rows in conflict; read by the sender before every op. */
  const conflicted = useRef(new Set<string>());
  const counts = useRef({ saved: 0, conflicted: 0 });
  const stuck = useRef(false);
  const scope = `${guild}:${viewer}`;
  const reviewName = `sharpen-queue:gameday:${scope}${REVIEW}`;
  const queueRef = useRef<ReturnType<typeof useOfflineQueue<unknown>>>(null);

  const loadConflicts = useCallback(
    async (store: QueueStore) => {
      const ops = await store.list(reviewName);
      const live: Conflict[] = [];
      for (const op of ops)
        if (Date.now() - op.at > MAX_AGE)
          await store.remove(reviewName, op.opId);
        else live.push(op.payload as Conflict);
      conflicted.current.clear();
      for (const row of conflictRows(live)) conflicted.current.add(row);
      setConflicts(live);
    },
    [reviewName],
  );

  const postOp = useCallback(
    (payload: object, opId: string, signal?: AbortSignal) =>
      sendFresh(
        () =>
          isWaitlistPayload(payload as Payload)
            ? post(
                "/api/gameday/bench/action",
                guild,
                csrf.current,
                {
                  ...payload,
                  game: (payload as WaitlistPayload).gameId,
                  requestId: opId,
                },
                signal,
              )
            : post(
                "/api/gameday/action",
                guild,
                csrf.current,
                { ...payload, opId },
                signal,
              ),
        async () => {
          const fresh = await query.refetch();
          if (fresh.data?.csrf) csrf.current = fresh.data.csrf;
        },
      ),
    [guild, query],
  );

  const settle = useRef(createSettle(() => Date.now())).current;
  const wiring = useMemo(
    () =>
      gamedayWiring({
        game: (gameId) => client.getQueryData<Game>(gameKey(guild, gameId)),
        setGame: (gameId, update) =>
          client.setQueryData<Game>(gameKey(guild, gameId), (before) =>
            before ? update(before) : before,
          ),
        queue: () => queueRef.current?.queue,
        conflicted: conflicted.current,
        saveConflict: async (record) => {
          const store = queueRef.current?.store;
          if (!store) return;
          await store.append(reviewName, record);
          await loadConflicts(store);
        },
        notice: (message) => toast_error(message),
        ask: (gameId, ask) => client.setQueryData(askKey(guild, gameId), ask),
        refresh: () => query.refetch(),
        now: () => Date.now(),
        counts: counts.current,
      }),
    [client, guild, loadConflicts, query, reviewName],
  );

  const offline = useOfflineQueue<unknown>(
    "gameday",
    scope,
    postOp,
    {
      classify: classifyGameday,
      blocked: wiring.blocked,
      prepare: wiring.prepare,
      wait: settle.wait,
      async onResult(op, result) {
        setHeld(null);
        await wiring.onResult(op, result);
        const payload = op.payload as Payload;
        // The move stays in the queue until the list shows it, so a second press never sends a stale version.
        if (isWaitlistPayload(payload))
          await client.refetchQueries({
            queryKey: waitlistKey(guild, payload.gameId),
          });
        // A publish that went over issues has no screen waiting on it: the receipt comes from here.
        if (
          (payload.action === "roster-publish" ||
            payload.action === "roster-update") &&
          payload.anyway
        )
          toast(
            payload.action === "roster-publish"
              ? "Lineup published"
              : "Lineup updated",
          );
        if (payload.action !== "attendance-mark")
          void client.invalidateQueries({
            queryKey: gameKey(guild, payload.gameId),
          });
        // Cancelling or restoring moves a game between the list and the called-off list.
        if (payload.action.startsWith("game-"))
          void client.invalidateQueries({ queryKey: todayKey(guild) });
      },
      onDrop(op, error) {
        const dropped = op.payload as Payload;
        // A refused move shows the list as it stands.
        if (isWaitlistPayload(dropped))
          void client.invalidateQueries({
            queryKey: waitlistKey(guild, dropped.gameId),
          });
        const ask = anywayOf(op.payload as Payload, error);
        if (ask) setAnyway(ask);
        else if ((op.payload as Payload).action === "lineup-method")
          toast_error(LINEUP_METHOD_FAILED);
        else toast_error((error as Error).message);
      },
      onHold(_op, error) {
        stuck.current = true;
        setHeld({
          message: (error as Error).message,
          signedOut: (error as ApiError).status === 401,
        });
      },
      onExpired(count) {
        toast_error(
          `${count} ${count === 1 ? "change" : "changes"} not saved after 48 hours.`,
        );
      },
    },
    ready,
  );
  queueRef.current = offline;
  const { queue } = offline;
  useEffect(() => {
    void loadConflicts(offline.store);
  }, [loadConflicts, offline.store]);

  // A batch is over when nothing is on the wire and only rows waiting for review are left.
  const waiting = offline.ops.filter(wiring.blocked).length;
  if (offline.ops.length > waiting && (!online || offline.held))
    stuck.current = true;
  const settled = !offline.sending && offline.ops.length === waiting;
  useEffect(() => {
    if (!settled) return;
    const { saved, conflicted: toReview } = counts.current;
    if (stuck.current && saved + toReview > 0) {
      const words = resultWords({ saved, conflicted: toReview, held: waiting });
      if (toReview || waiting) toast_error(words);
      else toast_ok(words);
    }
    counts.current.saved = 0;
    counts.current.conflicted = 0;
    stuck.current = false;
  }, [settled, waiting]);
  useEffect(() => {
    if (offline.ops.length === 0) setHeld(null);
  }, [offline.ops.length]);

  const send = useCallback(
    async (payload: Payload, options?: { settle?: boolean }) => {
      try {
        await submitOp(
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
        return;
      }
      warnVolatile(offline.store);
    },
    [client, guild, offline.store, queue, settle, wiring.blocked],
  );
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
      else await queue.clear();
      setHeld(null);
      setDiscarding(false);
    },
    [queue],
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
    [client, guild, queue, settle],
  );

  const exit = {
    to: "/apps/gameday",
    search: scopedSearch(search, guild),
  } as const;

  if (!game || gameScreen(game, query.error) !== "game") {
    const error = query.error;
    return (
      <HomeFrame title={dayLabel(Date.now() / 1000)} back={exit}>
        <Page>
          {denied ? (
            <Empty action={<ToHome />}>{refusal(denied)}</Empty>
          ) : error ? (
            error instanceof ApiError && error.status === 404 ? (
              <Empty action={<ToHome />}>Game not found.</Empty>
            ) : (
              <Failure
                error={
                  offlineError(error) || !online
                    ? new Error("You are offline.")
                    : error
                }
                action={
                  <>
                    <Button onClick={() => void query.refetch()}>Retry</Button>
                    <ToHome />
                  </>
                }
              />
            )
          ) : (
            <Pending page />
          )}
        </Page>
      </HomeFrame>
    );
  }
  const signIn = `/auth/discord?next=${encodeURIComponent(pathname)}`;
  const count = offline.ops.length;
  const props: ScreenProps = {
    game,
    guild,
    online,
    ops: offline.ops,
    live,
    held,
    conflicts: shownConflicts,
    send,
    sendInOrder,
    resolve,
    discard,
    change: exit,
    signIn,
    step,
    onStep: setStep,
  };
  const Screen =
    step === "lineup" ? Lineup : step === "roll" ? RollCall : After;
  return (
    <>
      <Screen {...props} />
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
          {offline.held && count > 1 ? (
            <Button onClick={() => void dropQueued(offline.held)}>
              Discard the held change
            </Button>
          ) : null}
        </ConfirmDialog>
      )}
    </>
  );
}

const toast_ok = (message: string) => toast(message, "success");
const toast_error = (message: string) => toast(message, "error");

export type { Held };
