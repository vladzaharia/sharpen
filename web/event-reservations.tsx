import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { matchingSkates } from "./apps/sharpening/roster";
import { ApiError, type EventRoster, get, workspaceKey } from "./client";
import { ROSTER_POLL_MS } from "./poll";

/** A failed refresh can leave a draft visible, never a revoked read. */
export function canRetainWork(error: unknown) {
  return (
    !(error instanceof ApiError) ||
    error.status >= 500 ||
    error.status === 408 ||
    error.status === 429
  );
}

/**
 * The roster refreshes on an interval while the tab is visible. After the
 * first load, polls ask for the live read, which the server answers from the
 * Workshop without a Discord call.
 */
export function useEventRoster(guild: string, eventId: string, enabled = true) {
  const client = useQueryClient();
  const queryKey = [...workspaceKey(guild), "event-roster", eventId];
  return useQuery<EventRoster>({
    enabled,
    queryKey,
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data && document.visibilityState === "visible"
        ? ROSTER_POLL_MS
        : false,
    refetchIntervalInBackground: false,
    queryFn: ({ signal }) =>
      get<EventRoster>("/api/event-roster", {
        guild,
        values: client.getQueryData(queryKey)
          ? { event: eventId, live: "1" }
          : { event: eventId },
        signal,
      }),
  });
}

export function useReservationFilter(event: EventRoster) {
  const [term, setTerm] = useState("");
  const [review, setReview] = useState("all");
  const rows = matchingSkates(event, term, review);
  const reviewed = [
    ...rows.reservations.filter((booking) => booking.completed_at),
    ...rows.walkIns,
  ];
  const at = (row: (typeof reviewed)[number]) =>
    "slot" in row ? (row.completed_at ?? 0) : row.created_at;
  return {
    term,
    setTerm,
    review,
    setReview,
    ...rows,
    latestReview: reviewed.sort((a, b) => at(b) - at(a))[0],
  };
}
