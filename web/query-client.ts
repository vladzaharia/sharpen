import { type Query, QueryCache, QueryClient } from "@tanstack/react-query";
import {
  clearForOther,
  repeatClear,
  sessionConfirmed,
} from "./apps/device/bridge";
import { clearQueues, dropQueues, purgeQueues } from "./apps/queue";
import { ApiError, embedded, retireProfileReads } from "./client";
import { createOffline, type Offline, type Verdict } from "./offline/client";
import { openShelf, removeShelves } from "./offline/database";
import { currentMarker } from "./offline/marker";
import { HOLDER } from "./offline/person";
import { beingReplaced, removeWorker } from "./offline/register";
import { isStale, mayPass } from "./refusals";

/** What a failed request says about access: only Sharpen's own answers take any away. */
export function verdictOn(error: unknown): Verdict {
  if (!(error instanceof ApiError) || error.foreign || error.status === 408)
    return "silent";
  if (error.status >= 500) return "silent";
  if (error.status === 401) return "over";
  if (mayPass(error)) return "paused";
  if (error.status === 404) return "missing";
  return error.status === 403 && !isStale(error) ? "refused" : "answered";
}

/** Access is gone: what the phone holds of it goes too. */
export const accessLost = (error: unknown) =>
  ["over", "refused", "missing"].includes(verdictOn(error));

/** The person may not see this now, for good or for a while: a screen shows nothing of it. A hidden team or person can return 404 as well as an explicit denial. */
export const accessRefused = (error: unknown) =>
  verdictOn(error) === "paused" || accessLost(error);

/** How long the pages take to be mounted anew for another person, in ms. */
export const REMOUNT = 250;

/** Empties the page of what an earlier session read, and of what it still asks for. A read that is `asking` goes on by itself; any other that is on the page starts again. */
export function leaveSession(
  client: QueryClient,
  asking: (query: Query) => boolean,
  answered?: Query,
) {
  const cache = client.getQueryCache();
  const again = new Set<Query>();
  for (const query of cache.getAll())
    if (query === answered) continue;
    else if (query.state.fetchStatus !== "idle" && asking(query))
      query.setState({ data: undefined, dataUpdatedAt: 0, status: "pending" });
    else if (query.getObserversCount()) again.add(query);
    else cache.remove(query);
  const predicate = (query: Query) => again.has(query);
  if (!answered) return void client.resetQueries({ predicate });
  for (const query of again) query.reset();
  // The pages of the person before are about to go: only what is still there by then asks.
  setTimeout(
    () =>
      void client.refetchQueries(
        { type: "active", predicate },
        { cancelRefetch: false },
      ),
    REMOUNT,
  );
}

/** Runs `run` when the person comes back to the page, or another tab changed who is confirmed. */
function onReturn(run: () => void) {
  if (typeof window === "undefined" || embedded) return;
  window.addEventListener("storage", ({ key }) => {
    if (key === null || key === HOLDER) run();
  });
  window.addEventListener("pageshow", run);
  window.addEventListener("focus", run);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") run();
  });
}

export function buildQueryClient(offline: Offline) {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onSuccess: (_, query) => offline.shown(query as Query),
      onError(error, query) {
        const hidden = accessRefused(error);
        if (!hidden && !offline.hasEnded(query as Query)) return;
        const [scope, guild, resource, person] = query.queryKey;
        const own =
          scope === "workshop" &&
          typeof guild === "string" &&
          resource === "profile" &&
          person === "self"
            ? guild
            : undefined;
        if (hidden && own) retireProfileReads(client, own);
        if (accessLost(error))
          void offline.denied(query, error, {
            asked: offline.askedUnder(query as Query),
            server: own,
            team: query.meta?.team?.(query.state.data),
          });
        // A network failure after a denial must not revive the last good read.
        // Preserve the error and observers so recovery remains an explicit retry.
        // Also applies to memberships and platform pages outside a workshop.
        if (query.state.data !== undefined) {
          query.setState({ data: undefined, dataUpdatedAt: 0 });
        }
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        retry: (count, error) =>
          !(error instanceof ApiError && error.status < 500) && count < 1,
      },
    },
  });
  offline.attach(client);
  // The strip does not wait for a request to fail.
  if (typeof window !== "undefined") {
    window.addEventListener("offline", offline.lost);
    window.addEventListener("online", offline.found);
  }
  return client;
}

export const offline = createOffline({
  // Discord frames the page inside its own site, where nothing is kept.
  notes: () =>
    embedded || typeof localStorage === "undefined" ? undefined : localStorage,
  shelf: openShelf,
  removeShelves,
  marker: () => (embedded ? undefined : currentMarker()),
  now: () => Date.now(),
  after(ms, run) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
  visible: () =>
    typeof document !== "undefined" && document.visibilityState === "visible",
  acting: () =>
    typeof navigator !== "undefined" &&
    navigator.userActivation?.isActive === true,
  queue: { clear: clearQueues, drop: dropQueues, keepOnly: purgeQueues },
  onReturn,
  files: removeWorker,
  device: {
    clear: clearForOther,
    again: repeatClear,
    confirmed: sessionConfirmed,
  },
  outdated: beingReplaced,
  judge: verdictOn,
  onLeft: (asking, answered) => leaveSession(queryClient, asking, answered),
});
export const queryClient: QueryClient = buildQueryClient(offline);
