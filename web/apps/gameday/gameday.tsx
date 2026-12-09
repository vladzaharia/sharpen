import {
  type UseQueryResult,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, get, post, workspaceKey } from "../../client";
import { clock, dayLabel } from "../../team/format";
import { Button, Empty, Failure, Pending, Sheet, toast } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useOfflineQueue } from "../queue";
import { MAX_AGE, type Op } from "../queue-store";
import { rememberRun, runKey, storedRun } from "../run";
import { AppShell } from "../shell";
import { After } from "./after";
import { Lineup } from "./lineup";
import {
  applySaved,
  type Conflict,
  classifyGameday,
  conflictOf,
  type DirectPayload,
  type Game,
  type Payload,
  replacement,
  type Today,
} from "./ops";
import { RollCall } from "./roll-call";
import { type GameTab, GameTabs } from "./tabs";

const REVIEW = ":review";
const today = (guild: string) => [...workspaceKey(guild), "gameday-today"];
const gameKey = (guild: string, id: string) => [
  ...workspaceKey(guild),
  "gameday-game",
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
}) => `${game.team?.name ?? "Team"} vs ${String(game.opponent ?? "TBD")}`;

export function GameDay() {
  const { guild } = useWorkspace();
  const { gameId } = useParams({ strict: false }) as { gameId?: string };
  const search = useSearch({ strict: false });
  const online = useOnline();
  const list = useQuery({
    queryKey: today(guild),
    queryFn: ({ signal }) =>
      get<Today>("/api/gameday/today", { guild, signal }),
    // The game screen needs the list only to change game.
    enabled: !gameId || search.pick === "1",
    refetchOnMount: "always",
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
  if (gameId) return <GameScreen key={`${guild}:${gameId}`} id={gameId} />;
  return (
    <AppShell app="gameday" title="Game Day" label="Game Day" brand>
      <Chooser
        guild={guild}
        list={list}
        online={online}
        pick={search.pick === "1"}
      />
    </AppShell>
  );
}

function Back() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className="button button--secondary"
      to="/apps"
      search={scopedSearch(search, guild, { from: "app" })}
    >
      Apps
    </Link>
  );
}

function Chooser({
  guild,
  list,
  online,
  pick,
}: {
  guild: string;
  list: UseQueryResult<Today, Error>;
  online: boolean;
  pick: boolean;
}) {
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const [chosen, setChosen] = useState("");
  const key = runKey("gameday", "self", guild);
  const games = list.data?.games ?? [];
  const open = useCallback(
    (id: string, remember = true) => {
      if (remember) rememberRun(key, { gameId: id }, list.data?.timeZone);
      void navigate({
        to: "/apps/gameday/$gameId",
        params: { gameId: id },
        search: scopedSearch(search, guild),
        replace: true,
      });
    },
    [guild, key, list.data?.timeZone, navigate, search],
  );
  const remembered = useMemo(
    () =>
      list.data
        ? storedRun(
            key,
            (target) =>
              games.find(
                (game) => game.id === (target as { gameId?: string })?.gameId,
              )?.id,
            list.data.timeZone,
          )
        : undefined,
    [games, key, list.data],
  );
  const direct = list.isSuccess
    ? games.length === 1
      ? games[0]?.id
      : pick
        ? undefined
        : remembered
    : undefined;
  useEffect(() => {
    if (direct) open(direct, games.length > 1);
  }, [direct, games.length, open]);
  const exit = () =>
    void navigate({
      to: "/apps",
      search: scopedSearch(search, guild, { from: "app" }),
    });

  if (list.error) {
    const error = list.error;
    if (error instanceof ApiError && error.status === 403)
      return (
        <Empty action={<Back />}>
          {error.code === "teams-off"
            ? error.message
            : "Captains and alternates only."}
        </Empty>
      );
    return (
      <div className="game-body">
        <Failure
          error={
            offlineError(error) || !online
              ? new Error("You are offline.")
              : error
          }
          retry={() => void list.refetch()}
          action={
            <>
              <Button onClick={() => void list.refetch()}>Retry</Button>
              <Back />
            </>
          }
        />
      </div>
    );
  }
  if (!list.data || direct) return <Pending />;
  if (!games.length)
    return (
      <div className="game-body">
        <Empty action={<Back />}>No upcoming games.</Empty>
      </div>
    );
  return (
    <Sheet
      title="Game Day"
      onClose={exit}
      className="sheet--setup"
      footer={
        <Button
          variant="primary"
          disabled={!chosen}
          onClick={() => open(chosen)}
        >
          Open
        </Button>
      }
    >
      <fieldset className="work-choice work-choice--list">
        <legend className="sr-only">Game</legend>
        {games.map((game) => (
          <label className="work-option" key={game.id}>
            <input
              type="radio"
              name="game"
              value={game.id}
              checked={chosen === game.id}
              onChange={() => setChosen(game.id)}
            />
            <span className="work-option-label">
              <strong>{gameTitle(game)}</strong>
              <small>
                {dayLabel(game.startsAt, list.data?.timeZone)},{" "}
                {clock(game.startsAt, list.data?.timeZone)}
              </small>
            </span>
          </label>
        ))}
      </fieldset>
    </Sheet>
  );
}

type Held = { message: string; signedOut: boolean };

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
      const before = client.getQueryData<Game>(key);
      const next = await get<Game | { unchanged: true; revision: number }>(
        "/api/gameday/game",
        {
          guild,
          values: { id, ...(before ? { since: before.revision } : {}) },
          signal,
        },
      );
      return "unchanged" in next && before ? before : (next as Game);
    },
    // The poll stops with the tab; going offline or hidden costs nothing.
    refetchInterval: online ? 10_000 : false,
    refetchIntervalInBackground: false,
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
  const game = query.data;
  const csrf = useRef("");
  if (game) csrf.current = game.csrf;

  const [tab, setTab] = useState<GameTab>("roll");
  const [held, setHeld] = useState<Held | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const results = useRef(0);
  const reviewName = `sharpen-queue:gameday:${guild}${REVIEW}`;

  const loadConflicts = useCallback(
    async (store: {
      list: (n: string) => Promise<Op[]>;
      remove: (n: string, id: string) => Promise<void>;
    }) => {
      const ops = await store.list(reviewName);
      const live: Conflict[] = [];
      for (const op of ops)
        if (Date.now() - op.at > MAX_AGE)
          await store.remove(reviewName, op.opId);
        else live.push(op.payload as Conflict);
      setConflicts(live);
    },
    [reviewName],
  );

  const handle = useRef<{ store?: Parameters<typeof loadConflicts>[0] }>({});
  const offline = useOfflineQueue<unknown>(
    "gameday",
    guild,
    (payload, opId) =>
      post("/api/gameday/action", guild, csrf.current, { ...payload, opId }),
    {
      classify: classifyGameday,
      onResult(op, result) {
        results.current += 1;
        const body = result as { conflict?: unknown };
        if (body.conflict) {
          const conflict = conflictOf(op, result as never);
          if (!conflict)
            toast_error(
              `${(result as { conflict: { by: string | null } }).conflict.by ?? "Someone"} changed this first.`,
            );
          if (conflict && handle.current.store) {
            const store = handle.current.store as unknown as {
              append: (n: string, o: Op) => Promise<void>;
              list: (n: string) => Promise<Op[]>;
              remove: (n: string, i: string) => Promise<void>;
            };
            void store
              .append(reviewName, {
                opId: op.opId,
                at: Date.now(),
                payload: conflict,
              })
              .then(() => loadConflicts(store));
          }
        }
        const payload = op.payload as Payload;
        client.setQueryData<Game>(gameKey(guild, payload.gameId), (before) =>
          before ? applySaved(before, payload, result as never) : before,
        );
        if (payload.action !== "attendance-mark")
          void client.invalidateQueries({
            queryKey: gameKey(guild, payload.gameId),
          });
        setHeld(null);
      },
      onDrop(_op, error) {
        toast_error((error as Error).message);
      },
      onHold(_op, error) {
        const status = (error as ApiError).status;
        if ((error as ApiError).code === "stale-page") void query.refetch();
        setHeld({
          message: (error as Error).message,
          signedOut: status === 401,
        });
      },
      onExpired(count) {
        toast_error(
          `${count} ${count === 1 ? "change" : "changes"} not saved after 48 hours.`,
        );
      },
    },
  );
  handle.current.store = offline.store;
  const { queue } = offline;
  useEffect(() => {
    void loadConflicts(offline.store);
  }, [loadConflicts, offline.store]);

  // Toast once when the queue drains.
  const was = useRef(0);
  useEffect(() => {
    if (was.current > 0 && offline.ops.length === 0 && results.current > 0)
      toast_ok(
        `${results.current} ${results.current === 1 ? "change" : "changes"} saved.`,
      );
    if (was.current === 0 && offline.ops.length > 0) results.current = 0;
    was.current = offline.ops.length;
  }, [offline.ops.length]);
  useEffect(() => {
    if (offline.ops.length === 0) setHeld(null);
  }, [offline.ops.length]);

  const [pending, setPending] = useState<{ id: string; payload: Payload }[]>(
    [],
  );
  const send = useCallback(
    async (payload: Payload) => {
      const token = crypto.randomUUID();
      setPending((list) => [...list, { id: token, payload }]);
      try {
        await queue.send(payload);
      } catch (error) {
        toast_error((error as Error).message);
      } finally {
        setPending((list) => list.filter((item) => item.id !== token));
      }
    },
    [queue],
  );

  const discard = useCallback(async () => {
    await queue.clear();
    setHeld(null);
  }, [queue]);
  const resolve = useCallback(
    async (conflict: Conflict, replace: boolean) => {
      await offline.store.remove(reviewName, conflict.opId);
      await loadConflicts(offline.store);
      if (replace) await send(replacement(conflict));
    },
    [loadConflicts, offline.store, reviewName, send],
  );

  /** The lineup actions only an online device does: sent now, never queued. */
  const direct = useCallback(
    async (payload: DirectPayload) => {
      const result = await post("/api/gameday/action", guild, csrf.current, {
        ...payload,
        opId: crypto.randomUUID(),
      });
      await client.invalidateQueries({
        queryKey: gameKey(guild, payload.gameId),
      });
      return result;
    },
    [client, guild],
  );

  const exit = {
    to: "/apps/gameday",
    search: scopedSearch(search, guild, { pick: "1" }),
  } as const;

  if (!game) {
    const error = query.error;
    return (
      <AppShell app="gameday" title="Game Day" label="Game Day" brand>
        <div className="game-body">
          {error ? (
            error instanceof ApiError && error.status === 404 ? (
              <Empty action={<Back />}>Game not found.</Empty>
            ) : error instanceof ApiError && error.status === 403 ? (
              <Empty action={<Back />}>
                {error.code === "teams-off"
                  ? error.message
                  : "Captains and alternates only."}
              </Empty>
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
                    <Back />
                  </>
                }
              />
            )
          ) : (
            <Pending />
          )}
        </div>
      </AppShell>
    );
  }
  void pathname;
  const signIn = `/auth/discord?next=${encodeURIComponent(pathname)}`;
  return (
    <>
      <GameTabs tab={tab} onTab={setTab} />
      {tab === "roll" ? (
        <RollCall
          game={game}
          guild={guild}
          online={online}
          ops={offline.ops}
          pending={pending}
          held={held}
          conflicts={conflicts}
          send={send}
          discard={discard}
          resolve={resolve}
          change={exit}
          signIn={signIn}
        />
      ) : (
        (() => {
          const Screen = tab === "lineup" ? Lineup : After;
          return (
            <Screen
              game={game}
              guild={guild}
              online={online}
              ops={offline.ops}
              pending={pending}
              held={held}
              send={send}
              direct={direct}
              discard={discard}
              change={exit}
              signIn={signIn}
            />
          );
        })()
      )}
    </>
  );
}

const toast_ok = (message: string) => toast(message, "success");
const toast_error = (message: string) => toast(message, "error");

export type { Held };
