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
import { clock, dayLabel, plural } from "../../team/format";
import {
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Pending,
  Sheet,
  toast,
} from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useOfflineQueue } from "../queue";
import { MAX_AGE, type QueueStore } from "../queue-store";
import { rememberRun, runKey, storedRun } from "../run";
import { AppShell } from "../shell";
import { After } from "./after";
import { Lineup } from "./lineup";
import {
  applyPoll,
  type Conflict,
  classifyGameday,
  conflictRows,
  type DirectPayload,
  type Game,
  gamedayWiring,
  type MarkPayload,
  type Payload,
  replacement,
  resultWords,
  sendFresh,
  stampMark,
  type Today,
  type Viewer,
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
  const [picked, setPicked] = useState("");
  const key = runKey("gameday", "self", guild);
  const games = list.data?.games ?? [];
  // The soonest game is preselected.
  const chosen =
    picked || [...games].sort((a, b) => a.startsAt - b.startsAt)[0]?.id || "";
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
              onChange={() => setPicked(game.id)}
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

/** A 403 on the game read after load: the person lost Captain or Teams went off. */
const deniedBy = (error: unknown) =>
  error instanceof ApiError && error.status === 403 ? error : null;

/** Said once per page when the browser keeps no queue on disk. */
let warnedVolatile = false;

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

  const [tab, setTab] = useState<GameTab>("roll");
  const [held, setHeld] = useState<Held | null>(null);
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
    (payload: object, opId: string) =>
      sendFresh(
        () =>
          post("/api/gameday/action", guild, csrf.current, {
            ...payload,
            opId,
          }),
        async () => {
          const fresh = await query.refetch();
          if (fresh.data?.csrf) csrf.current = fresh.data.csrf;
        },
      ),
    [guild, query],
  );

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
        now: () => Date.now(),
        counts: counts.current,
      }),
    [client, guild, loadConflicts, reviewName],
  );

  const offline = useOfflineQueue<unknown>(
    "gameday",
    scope,
    postOp,
    {
      classify: classifyGameday,
      blocked: wiring.blocked,
      prepare: wiring.prepare,
      async onResult(op, result) {
        setHeld(null);
        await wiring.onResult(op, result);
        const payload = op.payload as Payload;
        if (payload.action !== "attendance-mark")
          void client.invalidateQueries({
            queryKey: gameKey(guild, payload.gameId),
          });
      },
      onDrop(_op, error) {
        toast_error((error as Error).message);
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
    async (payload: Payload) => {
      const body = stampMark(
        payload,
        client.getQueryData<Game>(gameKey(guild, payload.gameId)),
        queue.ops(),
      );
      try {
        await queue.enqueue(body);
      } catch (error) {
        toast_error((error as Error).message);
        return;
      }
      if (!warnedVolatile && !offline.store.durable()) {
        warnedVolatile = true;
        toast_error("Changes not saved yet are lost if you close the app.");
      }
    },
    [client, guild, offline.store, queue],
  );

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

  /** The rows' latest intent wins: queued ops for a row in conflict are coalesced into it. */
  const latestFor = useCallback(
    (conflict: Conflict) => {
      const rowOps = offline.ops.filter((op) => {
        const payload = op.payload as Payload;
        return (
          payload.action === "attendance-mark" &&
          payload.gameId === conflict.gameId &&
          payload.personId === conflict.personId
        );
      });
      const last = rowOps.at(-1)?.payload as MarkPayload | undefined;
      return { rowOps, mine: last ? last.status : conflict.mine };
    },
    [offline.ops],
  );
  const shownConflicts = useMemo(
    () =>
      conflicts.map((conflict) => ({
        ...conflict,
        mine: latestFor(conflict).mine,
      })),
    [conflicts, latestFor],
  );
  const resolve = useCallback(
    async (conflict: Conflict, replace: boolean) => {
      const { rowOps, mine } = latestFor(conflict);
      // The row's waiting ops go first, while it is still blocked.
      await queue.remove(rowOps.map((op) => op.opId));
      await offline.store.remove(reviewName, `review:${conflict.opId}`);
      await loadConflicts(offline.store);
      if (replace) await queue.enqueue(replacement(conflict, mine));
      else void queue.replay();
    },
    [latestFor, loadConflicts, offline.store, queue, reviewName],
  );

  const live = useMemo(
    () => ({
      sending: offline.sending,
      held: offline.held,
      conflicts: conflicts
        .filter((conflict) => conflict.gameId === id)
        .map((conflict) => conflict.personId),
    }),
    [conflicts, id, offline.held, offline.sending],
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

  if (!game || denied) {
    const error = query.error;
    return (
      <AppShell app="gameday" title="Game Day" label="Game Day" brand>
        <div className="game-body">
          {denied ? (
            <Empty action={<Back />}>
              {denied.code === "teams-off"
                ? denied.message
                : "Captains and alternates only."}
            </Empty>
          ) : error ? (
            error instanceof ApiError && error.status === 404 ? (
              <Empty action={<Back />}>Game not found.</Empty>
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
  const signIn = `/auth/discord?next=${encodeURIComponent(pathname)}`;
  const count = offline.ops.length;
  return (
    <>
      <GameTabs tab={tab} onTab={setTab} />
      {tab === "roll" ? (
        <RollCall
          game={game}
          guild={guild}
          online={online}
          ops={offline.ops}
          live={live}
          held={held}
          conflicts={shownConflicts}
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
              live={live}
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
