import { QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError, retireProfileReads } from "./client";

/** A hidden team or person can return 404 as well as an explicit denial. */
export function accessLost(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError(error, query) {
      if (!accessLost(error)) return;
      const [scope, guild, resource, person] = query.queryKey;
      if (
        scope === "workshop" &&
        typeof guild === "string" &&
        resource === "profile" &&
        person === "self"
      )
        retireProfileReads(queryClient, guild, "denied");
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
