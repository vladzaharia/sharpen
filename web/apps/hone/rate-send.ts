import type { QueryClient } from "@tanstack/react-query";
import type {
  Rating,
  RatingChange,
  RatingReply,
  RatingWrite,
} from "../../../src/team/coaching/rating-types";
import { ApiError, post, workspaceKey } from "../../client";
import type { HubData } from "./data";

export type RateAt = {
  guild: string;
  team: string;
  staff: boolean;
  /** As the page has it when the write goes. */
  csrf: () => string;
};

function rated(
  mine: Record<string, Rating>,
  subject: string,
  rating: Rating | null,
) {
  const { [subject]: _, ...rest } = mine;
  return rating ? { ...rest, [subject]: rating } : rest;
}

/** The writes of one answer's thumbs. The reply goes into the cached data at
 * once. The rest is fetched again when the answer is left, so nothing moves
 * under the open popover. */
export function rateSender(client: QueryClient, at: RateAt, subject: string) {
  const surface = at.staff ? "gameday" : "player";
  const queryKey = [...workspaceKey(at.guild), surface, "hone", at.team];
  let here = true;
  let pending = 0;
  let behind = false;
  const refetch = () => {
    behind = false;
    void client.invalidateQueries({ queryKey });
  };
  const settle = () => {
    if (behind && !here && !pending) refetch();
  };
  return {
    open() {
      here = true;
    },
    leave() {
      here = false;
      removeEventListener("focus", refetch);
      settle();
    },
    async send(change: RatingChange) {
      pending++;
      try {
        const write: RatingWrite = { team: at.team, subject, ...change };
        const { rating } = await post<RatingReply>(
          `/api/${surface}/hone/rating`,
          at.guild,
          at.csrf(),
          write,
        );
        // A read begun before this write would bring the old rating back.
        await client.cancelQueries({
          queryKey,
          predicate: (query) => query.state.data !== undefined,
        });
        client.setQueriesData<HubData>(
          { queryKey },
          (data) =>
            data?.rate && {
              ...data,
              rate: {
                ...data.rate,
                mine: rated(data.rate.mine, subject, rating),
              },
            },
        );
        behind = true;
        return true;
      } catch (error) {
        // Gone, or no longer theirs: the page is behind and reads again now.
        if (error instanceof ApiError && error.status === 404) refetch();
        // Signed in again in another tab: the next write needs the new session's data.
        if (error instanceof ApiError && error.status === 401 && here)
          addEventListener("focus", refetch, { once: true });
        throw error;
      } finally {
        pending--;
        settle();
      }
    },
  };
}
