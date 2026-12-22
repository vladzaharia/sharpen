import { type Query, QueryCache, QueryClient } from "@tanstack/react-query";
import { ACCESS_ERRORS } from "../src/copy";
import { clearDevice } from "./apps/device/bridge";
import { clearQueues, dropQueues } from "./apps/queue";
import { ApiError, embedded, retireProfileReads } from "./client";
import { createOffline, type Offline, type Verdict } from "./offline/client";
import { openShelf, removeShelves } from "./offline/database";
import { currentMarker } from "./offline/marker";
import { beingReplaced, removeWorker } from "./offline/register";

/** What a failed request says about access: only Sharpen's own answers take any away. */
export function verdictOn(error: unknown): Verdict {
  if (!(error instanceof ApiError) || error.foreign || error.status === 408)
    return "silent";
  if (error.status >= 500) return "silent";
  if (error.status === 401) return "over";
  if (error.status === 404) return "missing";
  return error.status === 403 && error.message !== ACCESS_ERRORS.stale
    ? "refused"
    : "answered";
}

/** A hidden team or person can return 404 as well as an explicit denial. */
export const accessLost = (error: unknown) =>
  ["over", "refused", "missing"].includes(verdictOn(error));

/** Empties the page of what an earlier session read, without stopping what is being read now. */
function leaveSession(client: QueryClient) {
  const cache = client.getQueryCache();
  for (const query of cache.getAll())
    if (query.state.fetchStatus !== "idle")
      query.setState({ data: undefined, dataUpdatedAt: 0, status: "pending" });
    else if (!query.getObserversCount()) cache.remove(query);
  void client.resetQueries({ fetchStatus: "idle" });
}

export function buildQueryClient(offline: Offline) {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onSuccess: (_, query) => offline.shown(query as Query),
      onError(error, query) {
        if (!accessLost(error)) return;
        const [scope, guild, resource, person] = query.queryKey;
        const own =
          scope === "workshop" &&
          typeof guild === "string" &&
          resource === "profile" &&
          person === "self"
            ? guild
            : undefined;
        if (own) retireProfileReads(client, own, "denied");
        void offline.denied(query, error, {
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
  queue: { clear: clearQueues, drop: dropQueues },
  files: removeWorker,
  device: () => clearDevice({ otherPerson: true }),
  outdated: beingReplaced,
  judge: verdictOn,
  onLeft: () => leaveSession(queryClient),
});
export const queryClient: QueryClient = buildQueryClient(offline);
